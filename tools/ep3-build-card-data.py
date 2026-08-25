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

BOSS_ONLY_COLORS = {"brown", "gray", "white"}

PLAYABLE_SC_CLASSES = {"HU_SC", "RA_SC", "FO_SC"}

# The game spells a few abilities one way in a card's tag list and another way
# in the heading above that same ability's description, differing by more than
# whitespace so nothing automatic pairs them. Each entry here was confirmed by
# finding both spellings on one card: the tag, and the heading over the text
# that describes it.
EQUIVALENT_SPELLINGS = {
    "SC can't use": "SC cannot use",
    "A/T Swap Perm.": "A/T Swap Perm",
}

# Item flavour text is two originally-separate lines (what the item is, then
# an equip restriction) joined by the same line-joining code as everything
# else in flavour, with no punctuation between them - "Cane-type item Not
# for Humanoids" reads as one run-on sentence. Only inserted for a fixed set
# of clauses confirmed to be a complete restriction on their own, not a
# guess at every card: several others in the raw data are themselves cut
# short ("Hunter only unable", "Not for Humanoids Rangers cannot" - missing
# "equip") by the same kind of window-length issue as the ability-text leak
# above, and a period there would just dress up a truncation as if it were
# a finished sentence.
FLAVOUR_ITEM_TAG_RE = re.compile(r"^(Sword-type items?|Gun-type items?|Cane-type items?|Guard item|Mag)\s+(.+)$")
FLAVOUR_SAFE_RESTRICTIONS = {
    "Force only", "Hunter only", "Ranger only",
    "Forces cannot equip", "Hunters cannot equip", "Rangers cannot equip",
    "Not for Humanoids", "HUnewearl only",
    "Hunter or Humanoid only", "Ranger or Humanoid only",
}


def split_flavour_tag(flavour):
    m = FLAVOUR_ITEM_TAG_RE.match(flavour)
    if m and m.group(2) in FLAVOUR_SAFE_RESTRICTIONS:
        return f"{m.group(1)}. {m.group(2)}"
    return flavour


def strip_codes(s):
    return re.sub(r"\s+", " ", CONTROL_CODE.sub(" ", s)).strip()


def parse(src):
    cards = []
    ability_descriptions = {}   # name -> Counter of description variants
    ability_kinds = {}          # name -> "special" | "restriction"
    tag_usage = Counter()       # name -> how many cards carry it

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

        card_colors = {"left": colors("Left"), "right": colors("Right"), "top": colors("Top")}

        # The range grid the game draws on the card face: 6 rows of 5 cells,
        # "#" the card's own square, "*" a square it reaches, "-" nothing.
        # One card (Dark Meteor) marks its own square "@" instead, meaning it
        # reaches the square it stands on; leaving that out of the character
        # class silently truncated its grid mid-row.
        rng = re.search(r"^  Range:\n((?:    [-*#@]+\n?)+)", block, re.M)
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
                tag_usage[label] += 1

        # The Text block repeats each ability as "$CG$S<name>" followed by its
        # description, after an initial summary listing.
        text_lines = []
        tm = re.search(r"^  Text:\n((?:    .*\n?)*)", block, re.M)
        if tm:
            text_lines = [ln[4:].rstrip() for ln in tm.group(1).splitlines()]

        current = None
        buf = []
        # This card's own exact wording for each ability it carries, keyed by
        # the resolved tag name. Different cards genuinely say different
        # things under the same ability name - not just typos, but different
        # numbers: "Fixed Damage" inflicts 6 on one card and 1 on another,
        # "Freeze" triggers on a 6+ roll here and a 3+ roll there. Collapsing
        # to whichever wording is most common (which the glossary still does,
        # for browsing) would silently hand every other card the wrong number.
        own_descriptions = {}

        # A card's text describes that card's own abilities, so a heading is
        # resolved against this card's tags rather than against every name in
        # the game. That matters for the primed variants: a card tagged
        # "TP Power'" heads its detail block "TP Power" - the game drops the
        # mark when it draws the heading - and the variant's text (1/2 of the
        # sum) would otherwise be filed under the plain ability (1/3) and lost
        # to whichever wording appears on more cards.
        own_tags = [t["name"] for t in tags]

        def resolve(heading):
            for tag in own_tags:
                if tag == heading:
                    return tag
            squash = lambda x: re.sub(r"[\s\-]", "", x.lower())
            for tag in own_tags:
                if squash(tag) == squash(heading):
                    return tag
            bare = lambda x: squash(x).rstrip("'\u2019")
            for tag in own_tags:
                if bare(tag) == bare(heading):
                    return tag
            for tag in own_tags:
                if squash(EQUIVALENT_SPELLINGS.get(tag, tag)) == squash(heading):
                    return tag
            return heading

        def flush():
            nonlocal current, buf
            if current and buf:
                desc = strip_codes(" ".join(x.strip() for x in buf if x.strip()))
                if len(desc) > 3:
                    resolved = resolve(current)
                    ability_descriptions.setdefault(resolved, Counter())[desc] += 1
                    own_descriptions[resolved] = desc
            current, buf = None, []

        for ln in text_lines:
            stripped = ln.strip()
            # "$CG$S<name>" introduces a special ability; "$D<name>" a
            # restriction. Only the first was recognised before, which is why
            # restrictions like "Attack AC unable" and "SC block" looked as
            # though the game gave them no text - it does, it just marks them
            # differently.
            am = re.match(r"^\$C[A-Z]\$S(.+)$", stripped) or re.match(r"^\$D(.+)$", stripped)
            cm = re.match(r"^\$C[A-Z](?!\$)\s*(.+)$", stripped)
            # A "$D" heading wraps onto a line that simply starts with a space,
            # rather than repeating a colour code.
            wrap = re.match(r"^\s+(\S.*)$", ln) if ln[:1] == " " else None
            if am:
                flush()
                current = re.sub(r"\(Continue\)$", "", am.group(1)).strip()
                buf = []
            elif (cm or wrap) and current and not buf:
                if cm is None:
                    cm = wrap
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

        # Attach each ability's exact wording as it reads on this card, not
        # the glossary's collapsed guess. An ability the game never gives this
        # particular card any text for (a restriction like "SC only", or a
        # summary-only mention) is left without one; the UI falls back to the
        # glossary entry, which is the same "no text anywhere" case either way.
        for tag in tags:
            desc = own_descriptions.get(tag["name"])
            if desc:
                tag["description"] = desc

        # Line 0 is the card name; line 1 is a dashed rule the game draws
        # under it, and that "stray suffix" ("-----------sing" /
        # "-----------mult") is not decoration - it is the game's own label
        # for how many things an attack actually hits, confirmed against real
        # gameplay: a MULTI_RANGE card marked "mult" hits several things, one
        # marked "sing" (rare) hits only one despite reaching several squares.
        # It correlates with target_mode (SINGLE_RANGE->sing, MULTI_RANGE->
        # mult) but isn't identical to it, and it is NOT reliably determined
        # by the range grid's shape alone - two cards can share an identical
        # grid and differ here - so it has to come from this marker itself
        # rather than be inferred from range/targetMode after the fact.
        HITS_FOR_SUFFIX = {"sing": "single", "mult": "multiple", "all": "everyone"}
        # The separator sits right after the card's own name, but a long name
        # ("Heaven Punisher") wraps onto a second line first, so it isn't
        # reliably the second line of the block - only reliably the first
        # line that's a run of dashes.
        sep_index = next(
            (i for i, ln in enumerate(text_lines[:4]) if re.match(r"^-{5,}\S+$", ln.strip())),
            None,
        )
        sep_m = re.match(r"^-{5,}(\S+)$", text_lines[sep_index].strip()) if sep_index is not None else None
        hits = HITS_FOR_SUFFIX.get(sep_m.group(1)) if sep_m else None

        # Flavour text starts right after the separator, not at a fixed line -
        # a long card name wraps onto a second line before the separator ever
        # appears ("Heaven" / "Punisher" / "-----------mult"), and slicing
        # from a hardcoded index used to fold that wrapped name into the
        # flavour text ("Punisher Sword-type item...").
        #
        # KNOWN ISSUE, patched downstream in the committed JSON rather than
        # here (no raw source dump was available to test a fix against):
        # for 37 cards, the real flavour text is short ("Attack action",
        # "Gun-type item", ...) and the fixed 5-line/non-blank-line window
        # below runs past its end into the very next thing in the block -
        # that card's own ability name + description - producing e.g.
        # "Attack action During a" for Split Boost (real ability text:
        # "During a physical attack, gain AP..."). Confirmed and fixed by
        # detecting flavour text whose tail exactly matches the head of one
        # of the card's own ability descriptions and stripping the overlap.
        # A real fix here would need to stop at the same boundary that
        # ends flavour some other way (a blank line, a `$`-prefixed control
        # code, or the ability name line itself) rather than a fixed count.
        flavour_start = (sep_index + 1) if sep_index is not None else 1
        flavour = strip_codes(" ".join(
            ln.strip() for ln in text_lines[flavour_start:flavour_start + 5]
            if ln.strip() and not ln.strip().startswith("$") and not ln.strip().startswith("---")
        ))
        flavour = split_flavour_tag(flavour)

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
            # "single" / "multiple" / "everyone", from the game's own card
            # text (see HITS_FOR_SUFFIX above) - null for cards that don't
            # attack at all (mags, shields, decorative equipment).
            "hits": hits,
            "range": range_grid,
            "colors": card_colors,
            # Brown, grey and white connection colours only ever appear on
            # boss cards - nothing a player can hold links on them - so a card
            # carrying one isn't part of a normal collection.
            "bossOnlyColors": bool(set(sum(card_colors.values(), [])) & BOSS_ONLY_COLORS),
            # A story character card whose class is a creature class rather
            # than HU/RA/FO is a boss creature wearing an SC card, not a
            # character anyone plays as. The 24 real story characters are
            # exactly eight of each character class.
            "bossLocked": False,
            "bossCreature": (grab(r"^  Type: (\w+)", "").endswith("_SC")
                             and grab(r"^  Type: \w+, class: (\w+)") not in PLAYABLE_SC_CLASSES),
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
    # Normalise only whitespace and hyphens - the two things the game's own
    # line wrapping introduces. Stripping punctuation generally would collapse
    # "TP Power" into "TP Power'", which is a different ability, and the
    # survivor would take the other's description with it.
    def normalise(name):
        return re.sub(r"[\s\-]", "", name.lower())

    # Several abilities are spelled inconsistently in the game's own data -
    # "Tech x2" and "Tech X2", "Zero Damage" and "Zero damage". They are the
    # same ability, so they get one glossary entry under the spelling the
    # cards use most often, with the others recorded as aliases so a card
    # tagged with either spelling still resolves.
    groups = {}
    for nm in ability_kinds:
        groups.setdefault(normalise(EQUIVALENT_SPELLINGS.get(nm, nm)), []).append(nm)
    canonical = {}
    aliases = {}
    for key, names in groups.items():
        names.sort(key=lambda n: (-tag_usage[n], n))
        canonical[key] = names[0]
        aliases[names[0]] = names[1:]

    resolved, unknown = {}, []
    for nm, counter in ability_descriptions.items():
        key = canonical.get(normalise(nm))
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
    # Some abilities carry a genuinely different number or threshold on each
    # card - "Fixed Damage" inflicts 6 on one card and 1 on another, "Freeze"
    # triggers on a 6+ roll here and a 3+ roll there - not a wording variant of
    # the same fact. The glossary can only show one representative text, so it
    # says so rather than presenting one card's number as the ability's own.
    varies = {nm for nm, counter in ability_descriptions.items() if len(counter) > 1}

    glossary = [
        {
            "name": nm,
            "aliases": aliases.get(nm, []),
            "kind": kind,
            # Cards word the same ability identically; take the most common
            # rendering when they don't.
            "description": (ability_descriptions[nm].most_common(1)[0][0]
                            if nm in ability_descriptions else ""),
            "variesByCard": nm in varies,
        }
        for nm, kind in sorted(ability_kinds.items())
        if canonical.get(normalise(nm)) == nm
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

    # Some cards are usable only by one named character. Where that character
    # is a boss rather than anyone playable, the card is unusable too - and so
    # is the restriction naming it. The game states this in the restriction's
    # own text ("Only Amplum Umbla can use this card."), so it can be derived
    # rather than listed by hand.
    def unplayable(card):
        return bool(card.get("placeholderArt")) or card["playerCharacterSlot"] \
            or card["bossOnlyColors"] or card["bossCreature"]

    by_name = {}
    for c in cards:
        by_name.setdefault(c["name"], c)
    boss_locked_abilities = set()
    for entry in glossary:
        m = re.match(r"^Only (.+?) can use this card\.?$", entry["description"])
        if not m:
            continue
        owner = by_name.get(m.group(1).strip())
        if owner is not None and unplayable(owner):
            boss_locked_abilities.update({entry["name"], *entry["aliases"]})
    locked = 0
    for c in cards:
        if any(t["name"] in boss_locked_abilities for t in c["abilities"]):
            c["bossLocked"] = True
            locked += 1
    if boss_locked_abilities:
        print(f"cards usable only by a boss character: {locked} "
              f"(via {sorted(boss_locked_abilities)})")

    # An ability nothing collectable carries is noise in the glossary - it
    # belongs to a boss or unused entry the player can never hold. Drop those
    # entries, and report what went.
    collectable = [c for c in cards
                   if not c.get("placeholderArt")
                   and not c["playerCharacterSlot"]
                   and not c["bossOnlyColors"]
                   and not c["bossCreature"]
                   and not c["bossLocked"]]
    in_use = set()
    for c in collectable:
        for tag in c["abilities"]:
            in_use.add(tag["name"])
    kept = []
    for entry in glossary:
        names = {entry["name"], *entry["aliases"]}
        if names & in_use:
            kept.append(entry)
    dropped = len(glossary) - len(kept)
    glossary = kept
    print(f"collectable cards: {len(collectable)} of {len(cards)}")
    print(f"abilities dropped as boss/unused only: {dropped}")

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
