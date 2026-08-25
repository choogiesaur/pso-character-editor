#!/usr/bin/env python3
"""Scan a file for a known-correct sequence of Episode III card IDs, looking
for evidence that the file stores cards in the game's real display order.

Background: web/data/ep3-cards.json's own `id` is card ID, not display
order - the game's own menus number cards differently.
web/data/ep3-card-order.json holds the display position for every card
this has been able to confirm - originally built from cross-referencing
two fan sites against real screenshots, then superseded by a real hit
this script found directly in the game's own executable (PsoV3.dol): a
literal position array covering 508 of the 532 collectable cards. It
lives under web/data/ (not tools/) because the app fetches it directly to
offer a real "game order" sort.

This script doesn't assume a fixed record layout or a literal contiguous
array. For every known card, in every position, it looks for that card's
ID (and, since a table might be 0- or 1-indexed against something else,
ID-1 and ID+1 too) encoded several plausible ways, and records every byte
offset where a match turns up. Then, walking the known order position by
position, it greedily picks the smallest offset for each card that's still
larger than the offset picked for the previous one - the same idea as
longest-increasing-subsequence matching. If that chain covers most of the
matches found (not just a handful of coincidences), the file likely stores
cards in something close to real display order, even if the exact record
layout around each ID is still unknown.

Usage:
    python3 tools/ep3-find-card-order.py FILE [FILE ...]
    python3 tools/ep3-find-card-order.py --glob 'some/dir/**/*.bin'

Only files that pass the threshold are printed (a hit report showing the
matched (position, id, offset) chain). Use -v to see every file's stats,
including misses, so a string of near-misses doesn't look like silence.

.prs files are decompressed (Sega PRS/LZ77) before scanning, transparently.
"""

import argparse
import glob as globmod
import json
import os
import random
import struct
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ORDER_FILE = os.path.join(SCRIPT_DIR, "..", "web", "data", "ep3-card-order.json")


# ---------------------------------------------------------------- PRS
# Same decompressor as ep3-extract-card-images.py, copied rather than
# imported so this script has no PIL dependency.

def prs_decompress(data: bytes) -> bytes:
    out = bytearray()
    pos = 0
    ctrl = 0
    bits_left = 0

    def next_bit() -> int:
        nonlocal ctrl, bits_left, pos
        if bits_left == 0:
            ctrl = data[pos]
            pos += 1
            bits_left = 8
        bit = ctrl & 1
        ctrl >>= 1
        bits_left -= 1
        return bit

    while pos < len(data):
        if next_bit():
            out.append(data[pos])
            pos += 1
            continue
        if next_bit():
            if pos + 1 >= len(data):
                break
            a, b = data[pos], data[pos + 1]
            pos += 2
            offset = ((b << 8) | a) >> 3
            if offset == 0:
                break
            offset -= 0x2000
            size = a & 7
            if size == 0:
                if pos >= len(data):
                    break
                size = data[pos] + 1
                pos += 1
                if size == 1:
                    break
            else:
                size += 2
        else:
            size = (next_bit() << 1) | next_bit()
            size += 2
            if pos >= len(data):
                break
            offset = data[pos] - 0x100
            pos += 1
        start = len(out) + offset
        for i in range(size):
            out.append(out[start + i] if 0 <= start + i < len(out) else 0)
    return bytes(out)


# ---------------------------------------------------------------- encodings

# Each encoder turns an int card id into the candidate byte pattern(s) it
# might appear as. More than one pattern per name where a game could
# plausibly zero-pad or not (fixed-width text fields usually do).
def encodings_for(n: int):
    if n < 0:
        return
    yield "u16be", struct.pack(">H", n) if n <= 0xFFFF else None
    yield "u16le", struct.pack("<H", n) if n <= 0xFFFF else None
    yield "u32be", struct.pack(">I", n)
    yield "u32le", struct.pack("<I", n)
    if n <= 0xFF:
        yield "u8", bytes([n])
    yield "dec", str(n).encode()
    yield "dec3", f"{n:03d}".encode()
    yield "dec4", f"{n:04d}".encode()
    yield "hex2u", f"{n:02X}".encode()
    yield "hex2l", f"{n:02x}".encode()
    yield "hex4u", f"{n:04X}".encode()
    yield "hex4l", f"{n:04x}".encode()


ENCODING_NAMES = [
    "u16be", "u16le", "u32be", "u32le", "u8",
    "dec", "dec3", "dec4", "hex2u", "hex2l", "hex4u", "hex4l",
]


def find_all(data: bytes, pattern: bytes):
    """Every byte offset pattern occurs at, cheaply, via repeated find()."""
    if not pattern:
        return []
    offsets = []
    start = 0
    while True:
        idx = data.find(pattern, start)
        if idx == -1:
            return offsets
        offsets.append(idx)
        start = idx + 1


# ---------------------------------------------------------------- matching

def greedy_increasing_chain(known_order, occurrences_by_id):
    """known_order: list of (position, card_id) sorted by position.
    occurrences_by_id: {card_id: sorted list of byte offsets}.

    Walks known_order in order, greedily taking the smallest offset for
    each id that still beats the last one taken - the standard subsequence-
    matching greedy. Ids with no occurrence at all are skipped (not a
    failure - the file may simply not mention every card), but they don't
    advance last_offset either.

    Returns the chain of (position, card_id, offset) actually taken, plus
    how many known ids had at least one occurrence in the file at all
    (chain length vs this "found" count is the real signal: a long chain
    out of a small found count means the found ones were genuinely in
    order, not just numerous).
    """
    chain = []
    found_count = 0
    last_offset = -1
    for position, card_id in known_order:
        offs = occurrences_by_id.get(card_id)
        if not offs:
            continue
        found_count += 1
        # smallest offset strictly greater than last_offset
        lo, hi = 0, len(offs)
        while lo < hi:
            mid = (lo + hi) // 2
            if offs[mid] > last_offset:
                hi = mid
            else:
                lo = mid + 1
        if lo == len(offs):
            continue  # every occurrence is behind where we already are
        chosen = offs[lo]
        chain.append((position, card_id, chosen))
        last_offset = chosen
    return chain, found_count


def permutation_baseline(known_order, occurrences_by_id, trials=30, seed=0):
    """How long a chain the SAME occurrences produce under a random card
    order, not the real one. A weak encoding (u8 against ids under 256, for
    instance) is common enough in any file that a greedy chain finds a
    "100% match" against pure noise just as easily as against the real
    order - checked directly: shuffling the known order and re-running
    against a real file still produced 134/134 (100%) every time. Only the
    ids matter for this, not their claimed positions, so this reuses the
    already-found occurrences and just reshuffles cheaply.
    """
    ids = [card_id for _, card_id in known_order]
    rng = random.Random(seed)
    lengths = []
    for _ in range(trials):
        shuffled = list(ids)
        rng.shuffle(shuffled)
        fake_order = list(enumerate(shuffled, start=1))
        chain, _ = greedy_increasing_chain(fake_order, occurrences_by_id)
        lengths.append(len(chain))
    return lengths


def scan_file(path: str, known_order, delta_range, min_chain, min_rate, min_margin, verbose):
    raw = open(path, "rb").read()
    data = raw
    if path.endswith(".prs"):
        try:
            data = prs_decompress(raw)
        except Exception as e:
            if verbose:
                print(f"{path}: PRS decompress failed ({e}), scanning raw bytes instead")
            data = raw

    best = None  # (encoding, delta, chain, found_count, rate, occurrences_by_id)
    for enc_name in ENCODING_NAMES:
        for delta in delta_range:
            occurrences_by_id = {}
            any_pattern = False
            for position, card_id in known_order:
                n = card_id + delta
                pattern = dict(encodings_for(n)).get(enc_name)
                if not pattern:
                    continue
                any_pattern = True
                offs = find_all(data, pattern)
                if offs:
                    occurrences_by_id[card_id] = offs
            if not any_pattern:
                continue
            chain, found_count = greedy_increasing_chain(known_order, occurrences_by_id)
            if found_count == 0:
                continue
            rate = len(chain) / found_count
            if best is None or len(chain) > len(best[2]):
                best = (enc_name, delta, chain, found_count, rate, occurrences_by_id)

    if best is None:
        if verbose:
            print(f"{path}: no candidate ids found at all")
        return False

    enc_name, delta, chain, found_count, rate, occurrences_by_id = best
    passes_raw = len(chain) >= min_chain and rate >= min_rate

    baseline = None
    hit = False
    if passes_raw:
        # Real signal has to beat what pure noise achieves with the exact
        # same occurrence data, not just clear a fixed percentage - a weak
        # encoding clears 100% against noise just as easily as against the
        # truth (see permutation_baseline's docstring).
        baseline = permutation_baseline(known_order, occurrences_by_id)
        baseline_max = max(baseline)
        hit = len(chain) >= max(min_chain, baseline_max * min_margin)

    if hit or verbose:
        delta_label = f"id{'+' if delta > 0 else ''}{delta}" if delta else "id"
        print(f"\n{path}")
        print(f"  best encoding: {enc_name} ({delta_label}), chain {len(chain)}/{found_count} "
              f"found ({rate:.0%} in increasing order), {len(known_order)} known positions total")
        if baseline is not None:
            print(f"  random-order control ({len(baseline)} shuffles of the same occurrences): "
                  f"chain lengths {min(baseline)}-{max(baseline)}, avg {sum(baseline) / len(baseline):.1f}")
        if hit:
            print("  MATCH - beats the random-order control, not just noise:")
            for position, card_id, offset in chain[:40]:
                print(f"    position {position:>4}  id {card_id:>4}  offset 0x{offset:x} ({offset})")
            if len(chain) > 40:
                print(f"    ... and {len(chain) - 40} more")
        elif passes_raw:
            print("  REJECTED: chain length doesn't clear the random-order control - looks like noise, "
                  "not real ordering (this is exactly what happened with u8 against low ids: 100% "
                  "against the real order, 100% against every random shuffle too).")
    return hit


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="*", help="files to scan")
    ap.add_argument("--glob", action="append", default=[], help="glob pattern(s) of files to scan, in addition to FILES")
    ap.add_argument("--known-order", default=DEFAULT_ORDER_FILE, help="JSON file of {position, id, name} entries (default: web/data/ep3-card-order.json)")
    ap.add_argument("--delta", default="-1,0,1", help="comma-separated offsets to also try against each id, e.g. -1,0,1 (default)")
    ap.add_argument("--min-chain", type=int, default=20, help="minimum increasing-chain length to report a file (default 20)")
    ap.add_argument("--min-rate", type=float, default=0.85, help="minimum chain/found ratio to report a file (default 0.85)")
    ap.add_argument("--min-margin", type=float, default=1.3, help="real chain must be at least this many times the WORST-case random-shuffle chain to count (default 1.3)")
    ap.add_argument("-v", "--verbose", action="store_true", help="print stats for every file scanned, not just hits")
    args = ap.parse_args()

    known = json.load(open(args.known_order))
    known_order = sorted(((e["position"], e["id"]) for e in known), key=lambda p: p[0])
    deltas = [int(x) for x in args.delta.split(",")]

    paths = list(args.files)
    for pattern in args.glob:
        paths.extend(globmod.glob(pattern, recursive=True))
    paths = [p for p in paths if os.path.isfile(p)]
    if not paths:
        print("No files to scan.", file=sys.stderr)
        sys.exit(1)

    print(f"Scanning {len(paths)} file(s) against {len(known_order)} known card positions "
          f"(deltas {deltas}, {len(ENCODING_NAMES)} encodings each)...", file=sys.stderr)

    hits = 0
    for path in paths:
        try:
            if scan_file(path, known_order, deltas, args.min_chain, args.min_rate, args.min_margin, args.verbose):
                hits += 1
        except Exception as e:
            print(f"{path}: error ({e})", file=sys.stderr)

    if hits == 0:
        print("\nNo file matched the threshold.", file=sys.stderr)
    else:
        print(f"\n{hits} file(s) matched.", file=sys.stderr)


if __name__ == "__main__":
    main()
