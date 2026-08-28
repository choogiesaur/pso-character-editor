#!/usr/bin/env python3
"""Extract Episode III card artwork from a game disc's cardtex_full.afs.

The chain is: AFS archive -> PRS-compressed members -> GVM texture archive ->
GVR texture -> PNG. Every step is implemented here except getting the .afs off
the disc, which Dolphin does:

    dolphin-tool extract -i "PSO Episode III.rvz" -s cardtex_full.afs -o ./out

Then:

    python3 tools/ep3-extract-card-images.py out/files/cardtex_full.afs web/assets/images/ep3-cards/

Output is named after each texture's own internal name (e.g. A01_00.png), which
is what the game calls it.

The artwork is copyrighted Sega content - it is deliberately not committed to
this repository, and the output directory is gitignored. See
docs/ep3-card-images.md.
"""

import os
import re
import struct
import sys
from functools import reduce
from PIL import Image, ImageChops


# ---------------------------------------------------------------- PRS

def prs_decompress(data: bytes) -> bytes:
    """Sega's PRS (LZ77 variant). Verified byte-for-byte against newserv's own
    decompress-prs on real cardtex members."""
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
        if next_bit():                      # literal byte
            out.append(data[pos])
            pos += 1
            continue
        if next_bit():                      # long copy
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
                if size == 1:               # end marker
                    break
            else:
                size += 2
        else:                               # short copy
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


# ---------------------------------------------------------------- GVR

def _rgb565(v: int):
    return ((v >> 11 & 0x1F) * 255 // 31, (v >> 5 & 0x3F) * 255 // 63, (v & 0x1F) * 255 // 31)


def _rgb5a3(v: int):
    if v & 0x8000:  # opaque RGB555
        return ((v >> 10 & 0x1F) * 255 // 31, (v >> 5 & 0x1F) * 255 // 31, (v & 0x1F) * 255 // 31, 255)
    return ((v >> 8 & 0xF) * 255 // 15, (v >> 4 & 0xF) * 255 // 15, (v & 0xF) * 255 // 15,
            (v >> 12 & 0x7) * 255 // 7)


def decode_gvr(data: bytes):
    """Decode a GVRT chunk to an RGBA Pillow image."""
    i = data.find(b"GVRT")
    if i < 0:
        return None
    fmt_byte = data[i + 10]
    data_format = data[i + 11]
    width = struct.unpack(">H", data[i + 12:i + 14])[0]
    height = struct.unpack(">H", data[i + 14:i + 16])[0]
    px = data[i + 16:]
    if width == 0 or height == 0 or width > 4096 or height > 4096:
        return None

    img = Image.new("RGBA", (width, height))
    out = img.load()

    if data_format == 0x0E:                 # CMPR (GameCube DXT1)
        p = 0
        for by in range(0, height, 8):
            for bx in range(0, width, 8):
                for sy, sx in ((0, 0), (0, 4), (4, 0), (4, 4)):
                    if p + 8 > len(px):
                        return img
                    c0, c1 = struct.unpack(">HH", px[p:p + 4])
                    idx = px[p + 4:p + 8]
                    p += 8
                    a, b = _rgb565(c0), _rgb565(c1)
                    if c0 > c1:
                        pal = [a + (255,), b + (255,),
                               tuple((2 * a[k] + b[k]) // 3 for k in range(3)) + (255,),
                               tuple((a[k] + 2 * b[k]) // 3 for k in range(3)) + (255,)]
                    else:
                        pal = [a + (255,), b + (255,),
                               tuple((a[k] + b[k]) // 2 for k in range(3)) + (255,),
                               (0, 0, 0, 0)]
                    for r in range(4):
                        row = idx[r]
                        for c in range(4):
                            x, y = bx + sx + c, by + sy + r
                            if x < width and y < height:
                                out[x, y] = pal[(row >> (6 - c * 2)) & 3]
        return img

    if data_format in (0x04, 0x05):         # RGB565 / RGB5A3, 4x4 tiles
        p = 0
        for by in range(0, height, 4):
            for bx in range(0, width, 4):
                for r in range(4):
                    for c in range(4):
                        if p + 2 > len(px):
                            return img
                        v = struct.unpack(">H", px[p:p + 2])[0]
                        p += 2
                        x, y = bx + c, by + r
                        if x < width and y < height:
                            out[x, y] = _rgb565(v) + (255,) if data_format == 0x04 else _rgb5a3(v)
        return img

    if data_format == 0x06:                 # ARGB8888, 4x4 tiles, AR then GB planes
        p = 0
        for by in range(0, height, 4):
            for bx in range(0, width, 4):
                if p + 64 > len(px):
                    return img
                for r in range(4):
                    for c in range(4):
                        k = (r * 4 + c) * 2
                        al, rd = px[p + k], px[p + k + 1]
                        gr, bl = px[p + 32 + k], px[p + 32 + k + 1]
                        x, y = bx + c, by + r
                        if x < width and y < height:
                            out[x, y] = (rd, gr, bl, al)
                p += 64
        return img

    return None  # palette/intensity formats aren't used by the card art


# ---------------------------------------------------------------- GVM

def gvm_entries(data: bytes):
    """Yield (name, gvr_bytes) for each texture in a GVM archive."""
    if data[:4] != b"GVMH":
        return
    header_size = struct.unpack("<I", data[4:8])[0]
    flags = struct.unpack(">H", data[8:10])[0]
    count = struct.unpack(">H", data[10:12])[0]

    entry_size = 2
    if flags & 0x8:
        entry_size += 28
    if flags & 0x4:
        entry_size += 2
    if flags & 0x2:
        entry_size += 2
    if flags & 0x1:
        entry_size += 4

    names = []
    p = 12
    for _ in range(count):
        if p + entry_size > len(data):
            break
        name = ""
        if flags & 0x8:
            name = data[p + 2:p + 30].split(b"\0")[0].decode("latin-1")
        names.append(name)
        p += entry_size

    # Texture chunks follow the header, each its own GVRT.
    pos = 8 + header_size
    for n in range(count):
        i = data.find(b"GVRT", pos)
        if i < 0:
            break
        size = struct.unpack("<I", data[i + 4:i + 8])[0]
        yield (names[n] if n < len(names) else f"tex{n}"), data[i:i + 8 + size]
        pos = i + 8 + size


# ---------------------------------------------------------------- output

# The textures are fixed-size canvases with the art in one corner and the rest
# left blank - the game samples a UV sub-rect, so the padding never shows
# in-game. Trimming it means the PNGs are the card, not a card on a black
# field, so they can be laid out directly in a grid.
def trim_padding(img, threshold=12):
    rgb = img.convert("RGB")
    # The padding is whatever colour fills the corners. It's usually black, but
    # not always - a couple of textures pad with dark grey (24,24,24), which a
    # plain brightness cutoff never trims, leaving those cards at full canvas
    # size while every other card comes out ~180x140. Measuring the difference
    # from the actual corner colour rather than from black handles both.
    corners = [
        rgb.getpixel((0, 0)),
        rgb.getpixel((rgb.width - 1, 0)),
        rgb.getpixel((0, rgb.height - 1)),
        rgb.getpixel((rgb.width - 1, rgb.height - 1)),
    ]
    # Only trust a corner colour as padding when at least three corners agree,
    # and compare with a tolerance because the padding carries compression
    # noise - (24,24,24) shows up as (27,22,27) in one corner and (24,20,24)
    # in another, which exact matching never groups together. Full-bleed art
    # reaches the edge with a genuinely different colour in every corner, so
    # nothing reaches three and it falls back to black, leaving such cards
    # uncropped as before.
    def near(a, b, tolerance=8):
        return all(abs(x - y) <= tolerance for x, y in zip(a, b))

    background = (0, 0, 0)
    for candidate in corners:
        if sum(1 for c in corners if near(c, candidate)) >= 3:
            background = candidate
            break
    diff = ImageChops.difference(rgb, Image.new("RGB", rgb.size, background))
    # Any channel differing is enough; averaging would hide a shift in one.
    mask = reduce(ImageChops.lighter, diff.split()).point(lambda v: 255 if v > threshold else 0)
    box = mask.getbbox()
    if not box or box == (0, 0, img.width, img.height):
        return img
    return img.crop(box)


# C_###_00..03 are the four quadrants of one full-resolution card image -
# 00 top-left, 01 top-right, 02 bottom-left, 03 bottom-right - not four
# separate textures. Stitched here into a single 512x512 card, then trimmed
# once (trimming the quadrants individually would misalign the seams).
QUADRANT_ORDER = {"00": (0, 0), "01": (1, 0), "02": (0, 1), "03": (1, 1)}


def stitch_quadrants(tiles):
    """tiles: {"00": Image, ...} -> (stitched Image, is_card_back), or None."""
    if set(tiles) != set(QUADRANT_ORDER):
        return None
    w, h = tiles["00"].size
    out = Image.new("RGBA", (w * 2, h * 2))
    for key, (cx, cy) in QUADRANT_ORDER.items():
        if tiles[key].size != (w, h):
            return None
        out.paste(tiles[key], (cx * w, cy * h))

    # Not every C_ entry is a card face. Some cards (the story characters
    # especially) carry the shared card *back* here instead, stored as four
    # copies of the same tile rather than four quadrants of one picture. A real
    # card's quadrants always differ from each other, so identical tiles are
    # the tell.
    first = tiles["00"].tobytes()
    is_back = all(tiles[k].tobytes() == first for k in QUADRANT_ORDER)
    return out, is_back


# ---------------------------------------------------------------- main

def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    afs_path, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)

    data = open(afs_path, "rb").read()
    if data[:4] != b"AFS\0":
        sys.exit(f"{afs_path} is not an AFS archive")
    count = struct.unpack("<I", data[4:8])[0]

    written = skipped = 0
    quadrants = {}   # card id -> {"00": Image, ...}

    for i in range(count):
        off, size = struct.unpack("<II", data[8 + i * 8:16 + i * 8])
        if not off or not size:
            continue
        member = data[off:off + size]
        if member[:4] != b"GVMH":
            member = prs_decompress(member)
        for name, gvr in gvm_entries(member):
            img = decode_gvr(gvr)
            if img is None:
                skipped += 1
                continue
            base = name or f"entry{i:05d}"

            quad = re.match(r"^(C_\d{3}|[AB]\d{2})_(\d{2})$", base)
            if quad and quad.group(2) in QUADRANT_ORDER:
                quadrants.setdefault(quad.group(1), {})[quad.group(2)] = img
                continue

            sub = "face" if base.startswith("L_") else "thumb" if base.startswith("M_") else "art"
            d = os.path.join(out_dir, sub)
            os.makedirs(d, exist_ok=True)
            trim_padding(img).save(os.path.join(d, f"{base}.png"))
            written += 1
        if written and written % 500 == 0:
            print(f"  {written} images...", flush=True)

    full_dir = os.path.join(out_dir, "full")
    os.makedirs(full_dir, exist_ok=True)
    stitched = incomplete = 0
    back_dir = os.path.join(out_dir, "back")
    os.makedirs(back_dir, exist_ok=True)
    backs = 0
    art_dir = os.path.join(out_dir, "art")
    os.makedirs(art_dir, exist_ok=True)
    for group, tiles in sorted(quadrants.items()):
        result = stitch_quadrants(tiles)
        if result is None:
            incomplete += 1
            continue
        combined, is_back = result

        # The A##/B## series is the character (SC) artwork. It uses the same
        # quadrant layout but isn't keyed by card ID, so it lands in art/
        # under its own name rather than being treated as a card face.
        if not group.startswith("C_"):
            trim_padding(combined, threshold=4).save(os.path.join(art_dir, f"{group}.png"))
            written += 1
            continue

        card_id = group[2:]
        if is_back:
            # One tile is the whole design; the stitch is just it repeated.
            trim_padding(tiles["00"]).save(os.path.join(back_dir, f"C_{card_id}.png"))
            backs += 1
        else:
            # Card faces are a fixed-size canvas with the card in the top
            # portion. Trim conservatively - these have genuinely dark art, and
            # an aggressive threshold eats into it.
            trim_padding(combined, threshold=4).save(os.path.join(full_dir, f"C_{card_id}.png"))
            stitched += 1
        written += 1
    print(f"stitched {stitched} full-size card faces, {backs} card backs" + (f", {incomplete} incomplete" if incomplete else ""))

    print(f"wrote {written} PNGs to {out_dir}" + (f" ({skipped} textures skipped: unsupported format)" if skipped else ""))


if __name__ == "__main__":
    main()
