#!/usr/bin/env python3
"""Build web/data/ep3-cards.json and web/data/ep3-abilities.json.

Source is newserv's own card table, via its `show-ep3-cards` dump:

    cd /path/to/newserv && ./newserv show-ep3-cards > cards.txt
    python3 tools/ep3-build-card-data.py cards.txt web/data/

Card IDs in that dump are HEXADECIMAL (`Card: 000A "Handgun"` is card 10), which
is easy to misread as decimal and produces a silently-wrong table if you do.

Two files come out:
  ep3-cards.json     - one entry per card: identity, stats, abilities, text
  ep3-abilities.json - glossary of every named ability, with the game's own
                       description text, gathered from the cards that have it
"""

import json
import os
import re
import sys
from collections import Counter


# The card text is full of the game's own inline control codes - $CG and
# friends set colour, $S* / $D* mark ability names and drawbacks. They mean
# nothing outside the game's own renderer, so they come out of display text.
CONTROL_CODE = re.compile(r"\$[A-Za-z]{1,2}")


def strip_codes(s):
    return re.sub(r"\s+", " ", CONTROL_CODE.sub(" ", s)).strip()


def parse(src):
    cards = []
    ability_descriptions = {}   # name -> Counter of description variants
    ability_kinds = {}          # name -> "special" | "restriction"

    for block in re.split(r"^Card: ", src, flags=re.M)[1:]:
        m = re.match(r'([0-9A-Fa-f]+) "(.*?)"\s*$', block, re.M)
        if not m:
            continue
        card_id, name = int(m.group(1), 16), m.group(2)

        def grab(pat, default=None):
            mm = re.search(pat, block, re.M)
            return mm.group(1) if mm else default

        # Stats are kept as the game's own display strings rather than plain
        # numbers: "+2" (a bonus), "=5" (an override), "3?" (varies) and
        # "(blank)" (the card simply has no such stat) all mean different
        # things on the card face, and coercing them to integers loses that.
        # "(blank)" becomes null so the UI can leave the slot empty.
        stat_line = re.search(r"^  HP: (\S+), AP: (\S+), TP: (\S+), MV: (\S+)$", block, re.M)

        def stat(n):
            if not stat_line:
                return None
            v = stat_line.group(n).rstrip(",")
            return None if v == "(blank)" else v

        # The coloured bars the game prints down the left and right edges of a
        # card, plus one along the top. They're the connection colours: two
        # cards can be linked when an edge colour matches, so they're part of
        # how a card reads, not decoration. "(none)" means that edge is bare.
        def colors(edge):
            v = grab(rf"^    {edge}: (.*)$")
            if not v or v == "(none)":
                return []
            return [t for t in (x.strip() for x in v.split(",")) if t and t != "(none)"]

        # The range grid the game draws on the card face: 6 rows of 5 cells,
        # "#" the card's own square, "*" a square it reaches, "-" nothing.
        rng = re.search(r"^  Range:\n((?:    [-*#]+\n?)+)", block, re.M)
        range_grid = [ln.strip() for ln in rng.group(1).splitlines() if ln.strip()] if rng else None
        drops = re.findall(r"mode=(\w+)", block)

        # "Tags: S: Attack Block, S: Heavy Steps, D: SC only" - S is a special
        # ability the card grants, D a restriction on using it.
        tags = []
        tag_line = grab(r"^  Tags: (.*)$")
        if tag_line:
            for raw in tag_line.split(","):
                raw = raw.strip()
                tm = re.match(r"^([SD]):\s*(.+)$", raw)
                if not tm:
                    continue
                kind = "special" if tm.group(1) == "S" else "restriction"
                label = re.sub(r"\(Continue\)$", "", tm.group(2)).strip()
                if not label:
                    continue
                tags.append({"name": label, "kind": kind})
                ability_kinds.setdefault(label, kind)

        # The Text block repeats each ability as "$CG$S<name>" followed by its
        # description, after an initial summary listing.
        text_lines = []
        tm = re.search(r"^  Text:\n((?:    .*\n?)*)", block, re.M)
        if tm:
            text_lines = [ln[4:].rstrip() for ln in tm.group(1).splitlines()]

        current = None
        buf = []

        def flush():
            nonlocal current, buf
            if current and buf:
                desc = strip_codes(" ".join(x.strip() for x in buf if x.strip()))
                if len(desc) > 3:
                    ability_descriptions.setdefault(current, Counter())[desc] += 1
            current, buf = None, []

        for ln in text_lines:
            stripped = ln.strip()
            am = re.match(r"^\$C[A-Z]\$S(.+)$", stripped)
            cm = re.match(r"^\$C[A-Z](?!\$)\s*(.+)$", stripped)
            if am:
                flush()
                current = re.sub(r"\(Continue\)$", "", am.group(1)).strip()
                buf = []
            elif cm and current and not buf:
                # The ability *name* is wrapped to fit the game's text box:
                # "$CG$STimed / $CG  Paralyzed / $CG  Death" is one ability,
                # "Timed Paralyzed Death". Only the heading is ever split this
                # way, so a coloured line before any description text belongs
                # to the name, not to the description.
                tail = cm.group(1).strip()
                # A name broken at a hyphen ("Anti-" / "Abnormality") rejoins
                # with no space; anywhere else the break was at a space.
                current = (current + tail if current.endswith("-")
                           else f"{current} {tail}").strip()
            elif not stripped:
                # The game paginates long descriptions: a page ends with
                # "(Continue)" and the rest follows after a blank line with no
                # repeated heading. Treating that blank as the end of the
                # ability truncates every long description mid-sentence, so
                # keep accumulating when the marker is present.
                if buf and buf[-1].strip() == "(Continue)":
                    buf.pop()
                    continue
                flush()
            elif current:
                buf.append(ln)
        flush()

        # Line 0 is the card name and line 1 is a separator rule the game
        # draws ("-----------sing" and similar - dashes with a stray suffix),
        # so neither belongs in the description.
        flavour = strip_codes(" ".join(
            ln.strip() for ln in text_lines[1:6]
            if ln.strip() and not ln.strip().startswith("$") and not ln.strip().startswith("---")
        ))

        cards.append({
            "id": card_id,
            "name": name,
            # The game names a card "???" when it fills the name in at runtime.
            # That is only ever the player's own SC card: twelve slots per side,
            # one per PSO character class, showing a class silhouette until a
            # character is loaded into it. They are real card IDs the save can
            # hold a count for, but nothing anyone collects.
            "playerCharacterSlot": name.strip() == "???",
            "type": grab(r"^  Type: (\w+)"),
            "class": grab(r"^  Type: \w+, class: (\w+)"),
            "rank": grab(r"^  Rank: (\S+)"),
            "cost": int(grab(r"^  Cost: (\d+)", "0")),
            "hp": stat(1),
            "ap": stat(2),
            "tp": stat(3),
            "mv": stat(4),
            "targetMode": grab(r"^  Target mode: (\S+)"),
            "range": range_grid,
            "colors": {"left": colors("Left"), "right": colors("Right"), "top": colors("Top")},
            "capabilities": grab(r"^  Capabilities: (.*)$"),
            "assistTurns": int(grab(r"^  Assist turns: (\d+)", "0")),
            "usability": grab(r"^  Usability condition: (\S+)"),
            "undroppable": bool(drops) and all(d == "FORBIDDEN" for d in drops),
            "abilities": tags,
            "flavour": flavour,
        })

    cards.sort(key=lambda c: c["id"])

    # The Tags: lines are the authoritative spelling of every ability name, so
    # every description gets keyed back to one. The wrapped headings in the
    # Text block differ only in whitespace and hyphenation, which normalising
    # away resolves; a name that still doesn't match a tag came from a heading
    # the game ran together with its own body text, and its "description" is
    # that mangled run-on rather than anything worth showing.
    canonical = {re.sub(r"[^a-z0-9]", "", nm.lower()): nm for nm in ability_kinds}
    resolved, unknown = {}, []
    for nm, counter in ability_descriptions.items():
        key = canonical.get(re.sub(r"[^a-z0-9]", "", nm.lower()))
        if key is None:
            unknown.append(nm)
            continue
        resolved.setdefault(key, Counter()).update(counter)
    ability_descriptions = resolved
    if unknown:
        print(f"dropped {len(unknown)} descriptions with no matching tag: {sorted(unknown)}")

    # Every ability a card can carry gets a glossary entry, so the UI's
    # ability links always resolve. Some never get prose in-game - they're
    # restrictions like "SC only" or "No Tech" that say all they need to in
    # the name - and those come through with an empty description.
    glossary = [
        {
            "name": nm,
            "kind": kind,
            # Cards word the same ability identically; take the most common
            # rendering when they don't.
            "description": (ability_descriptions[nm].most_common(1)[0][0]
                            if nm in ability_descriptions else ""),
        }
        for nm, kind in sorted(ability_kinds.items())
    ]
    return cards, glossary


# Some cards ship no artwork of their own - the game gives them the shared
# card-back design instead. Every one of them is also undroppable, and they're
# things like "HHUmer" and "Castor" rather than collectable cards, so they read
# as boss/NPC/unused entries rather than anything a player can hold. There's no
# flag for this in the card table, but "uses the placeholder image" is directly
# observable: whichever face image is shared by many card IDs is the
# placeholder, and every card using it gets marked.
def mark_placeholder_art(cards, face_dir):
    try:
        from PIL import Image
    except ImportError:
        return 0
    import collections
    import hashlib

    by_hash = collections.defaultdict(list)
    for c in cards:
        path = os.path.join(face_dir, f"L_{c['id']:03d}.png")
        if not os.path.exists(path):
            continue
        thumb = Image.open(path).convert("RGB").resize((48, 48))
        by_hash[hashlib.md5(thumb.tobytes()).hexdigest()].append(c)

    # There is more than one placeholder: some cards get the shared card back,
    # others the "C.A.R.D Revolution" logo plate. Flag every image that a whole
    # block of cards shares rather than just the largest such group, or the
    # cards on the second placeholder look like their art failed to load.
    #
    # A real card's art is its own, so sharing is the tell - but two cards do
    # legitimately share one picture, so require a decent-sized group before
    # calling an image a placeholder.
    flagged = 0
    for group in by_hash.values():
        if len(group) < 5:
            continue
        for c in group:
            c["placeholderArt"] = True
        flagged += len(group)
    return flagged


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    src = open(sys.argv[1], encoding="utf-8", errors="replace").read()
    out_dir = sys.argv[2]
    cards, glossary = parse(src)

    # Optional third argument: the extracted face-image directory, used to flag
    # cards that have no artwork of their own.
    if len(sys.argv) > 3:
        n = mark_placeholder_art(cards, sys.argv[3])
        print(f"cards with no artwork of their own (boss/unused): {n}")

    if len(cards) != 700:
        print(f"warning: expected 700 cards, parsed {len(cards)}", file=sys.stderr)

    json.dump(cards, open(os.path.join(out_dir, "ep3-cards.json"), "w"), separators=(",", ":"))
    json.dump(glossary, open(os.path.join(out_dir, "ep3-abilities.json"), "w"), separators=(",", ":"))

    with_ability = sum(1 for c in cards if c["abilities"])
    print(f"cards: {len(cards)} (ids {cards[0]['id']}-{cards[-1]['id']}), {with_ability} with named abilities")
    print(f"abilities in glossary: {len(glossary)}")
    described = sum(1 for g in glossary if g["description"])
    print(f"  with a real description: {described}")


if __name__ == "__main__":
    main()
