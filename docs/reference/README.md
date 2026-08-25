# External reference material

Third-party content kept locally to inform work on this project, never
committed (see `.gitignore` in this folder — everything except this file and
the gitignore itself is excluded).

## `ep3-card-order-wiki.html`

Raw page content from the Fandom PSO wiki's Episode III card list:

<https://phantasystar.fandom.com/wiki/Phantasy_Star_Online_Episode_III_C.A.R.D._Revolution/Card_List>

The user supplied this directly (pasted from their own browser) after
`WebFetch` returned `HTTP 402 Payment Required` from its own fetch proxy on
this URL — Fandom itself isn't normally paywalled, so that looks like a tool/
proxy limitation rather than the site actually blocking access.

**Purpose:** a candidate source for the Episode III collection page's
still-unsolved "real game order" sort (see `project_ep3_true_card_order_unresolved`
in the auto-memory store). **Not authoritative** — per the user, corroborate
against real screenshots before trusting any part of it, the same as any
other fan wiki.

**What's saved:** only the first page load the user pasted, which the
platform truncated at 50,000 characters. It covers card numbers 1 through
roughly 63 (through the "51-100" table, cut off partway through). The page's
own table of contents lists far more sections - 1-50 through 451-477, plus
"Event cards" and "Unobtainable cards" - none of which are captured yet.

**Confirmed against the app's own data**, cross-referencing the wiki's
"card number" column (1, 2, 3, ...) with `web/data/ep3-cards.json` by name:
this numbering is *not* sequential card ID - it's the same in-game display
order the user demonstrated with real screenshots earlier (No.1 Akiko's Wok
= id 341, No.2 Saber = id 9, No.3 DB's Saber = id 15, No.4 Durandal = id 582,
matching exactly). The wiki content is a genuine lead, not a fan
reconstruction.

Extracted so far (wiki number → name, from the truncated HTML):

```
1  Akiko's Wok        11 Sword              21 Dark Flow          31 Chameleon Scythe   41 Plantain Huge Fan  51 Lightning Partisan
2  Saber               12 Flowen's Sword     22 Dagger             32 Partisan           42 Berdysh            52 Double Saber
3  DB's Saber          13 Last Survivor      23 Blade Dance        33 Brionac            43 Slicer             53 Stag Cutlery
4  Durandal            14 Dragon Slayer      24 Cross Scar         34 Vjaya              44 Slicer of Assassin 54 Monkey King Bar
5  Kaladbolg           15 Zanba              25 Berill's Hands     35 Red Partisan       45 Diska of Liberator 55 Black King Bar
6  Delsaber's Buster   16 Red Sword          26 Akiko's Wok Set    36 Imperial Pick      46 Diska of Braveman  56 Meteor Cudgel
7  Red Saber           17 Victor Axe         27 Twin Chakram       37 Soul Eater         47 Rappy's Fan        57 Double Cannon
8  Elysion             18 Chain Sawd (sic)   28 Red Dagger         38 Madam's Umbrella   48 Flight Fan         58 Photon Claw
9  Ancient Saber       19 Sealed J-Sword     29 P-Arm's Blade      39 Madam's Umbrella+  49 Red Slicer         59 Silence Claw
10 Lavis Cannon        20 Tsumikiri J-Sword  30 Lavis Blade        40 Madam's Parasol    50 Flight Cutter      60 Booma's Claw

61 Morning Glory
62 Rika's Claw
63 Rika's Claw+
(cut off here - "Heart Poumn..." partially visible, then truncated)
```

"Chain Sawd" at 18 reads as a wiki typo for "Chain Sword", going by every
other entry in that block being a sword-family weapon.

**To finish this:** either have the user paste the remaining sections in
further chunks, or find a way past the WebFetch 402 to pull the rest
directly.

## `taverne-oxenfurt/`

A second, independently-built candidate source for the same "real game
order" question:

<https://taverne-oxenfurt.com/PSO3/database.html>

A fan-made card database (French-authored, per its own code comments) that
splits its data across `js/{weapon,action,assist,enemy,equipment,boss,
character}-cards.js` - plain browser-global JS files (`const weaponCards =
[...]`), fetched directly with `curl` (no paywall/proxy issue this time).
Most entries carry a `cardNumber` field, which turns out to be the *same*
global 1-477 in-game ordering the wiki above uses (matched by fetching and
diffing, not assumed).

**Saved as-is** (`*.js`, one per category) plus `matched-to-project-ids.json`
- `[cardNumber, name, project card id, category]` tuples, built by
cross-referencing every `cardNumber` entry against `web/data/ep3-cards.json`
by name (with light normalization for spacing/punctuation and one known
word-order variant, "Partisan of Lightning" -> "Lightning Partisan").

**Coverage:** 355 of 700 project cards matched to a real position (positions
1-477, no duplicates, no name collisions). `boss-cards.js` and
`character-cards.js` carry no `cardNumber` at all (boss-cards.js is
explicitly 3 placeholder examples, per its own "Exemples de cartes Boss"
comment - not real data) and aren't part of the 355.

**Cross-validated three ways, not just trusted:**
- Against the wiki table above (positions 1-63): 53 direct name matches,
  zero position conflicts. The rest of the gap is the wiki having six
  entries (58-63) this site is simply missing, plus formatting-only
  differences (whitespace, "Chain Sawd" vs "ChainSawd") - not disagreements.
- Against the user's original screenshots (No.1 Wok=id 341 ... No.4
  Durandal=id 582): exact match.
- Against a new screenshot the user provided (2026-08-25, in-game Japanese
  UI, 8 Saber/Sword-family cards): the visible sequence (Wok, Saber, DB's
  Saber, Durandal, Delsaber's Buster, Red Saber, Sword, Flowen's Sword) maps
  to this source's positions 1, 2, 3, 4, 6, 7, 11, 12 - not consecutive, but
  a strictly increasing subsequence. The screenshot is evidently a filtered
  view (it skips Kaladbolg at 5 and Elysion at 8 - a rare-rank card, so
  maybe rarity-filtered), not a contradiction of the ordering itself.

**Caveat:** the wiki and this site share a couple of identical idiosyncratic
typos ("Chain Sawd" appears literally the same way in both), which suggests
some shared lineage rather than two fully independent sources - worth
keeping in mind, though the screenshot cross-checks above are independent
(they come from the actual game).

**Still not complete:** 345 of 700 cards have no confirmed position from
either source. Good enough to know the ordering scheme (subtype-grouped,
starting at 1 per major category) but not enough to ship a full "game
order" sort - see `project_ep3_true_card_order_unresolved` in memory.

## `ep3-text-tables/`

Not third-party this time - the game's own extracted text, copied in from
`/fedora-data/dev/ep3-extract/files/` (an earlier session's disc extraction,
outside this repo) so it isn't lost. Still copyrighted Sega content, still
gitignored, same reasoning as `web/data/ep3-cards/`'s card art.

`TextCardE.bin`/`TextCardJ.bin` (English/Japanese, 772,100 bytes each): a
4-byte file header, then 754 fixed 1024-byte records. Each record's text
starts with `\t\t` + the card's own ID as decimal ASCII + `\0` + name + `\n`
+ ability/flavour text, zero-padded to the record boundary - checked one
record byte-by-byte in full (card 341, Akiko's Wok) and there's nothing
else in there, no separate order field.

`id-to-name-en.json`/`id-to-name-ja.json`: parsed straight out of the two
`.bin` files with `` \t\t(\d{1,3})\x00([^\n\x00]{1,60})\n `` (696/754 and
700/754 records respectively - the rest have a name wrapping across 2+
lines, same issue `tools/ep3-build-card-data.py` already handles for its
own source). Keyed by the project's own card `id`, since that's what the
embedded number turned out to be - confirmed this is *not* the real display
order (Wok's own record declares itself `341`, not `1`).

**Why this exists:** used to conclusively rule out two of the "not
finished" leads in `project_ep3_true_card_order_unresolved` - whether this
table carries a separate ordering field (checked byte-by-byte: no), and
whether Japanese kana reading order predicts the real order (decoded the
Japanese names and tested it directly: no, doesn't match at all). Kept
around in case a different question about the game's own text ever comes
up - full English/Japanese names per card id are useful data.

### `PsoCardDataTbl_Base.prs` / `.bin` / `disc-file-list-europe.txt`

Pulled straight off the actual disc (`dolphin-tool extract`, the Europe
multi-language `.rvz` - both this file and its Japan-only sibling are at
`/run/media/luke/Data SSD/Games/GameCube/Games/`), not from newserv's
reimplementation. `disc-file-list-europe.txt` is the full file tree
(`dolphin-tool extract -l`), kept for reference the next time a different
question comes up about where something lives on the disc.

`PsoCardDataTbl_Base.prs` decompresses (the project's own `prs_decompress`
in `tools/ep3-extract-card-images.py`) to `PsoCardDataTbl_Base.bin`,
207,584 bytes - a much richer per-card struct than the text tables above:
fixed 296-byte records, 700 of them, each holding the card's internal
ASCII codename (e.g. `"Orland"`) plus its Shift-JIS Japanese name and a
lot of other binary fields not yet mapped. This looked like the single
most promising remaining lead - the actual source table, not a
reimplementation - so it got the closest look.

**Conclusively ID order too, not display order:** matched 666 of 700
records by name against `web/data/ep3-cards.json`, and the resulting id
sequence is strictly ascending - zero inversions across all 665 adjacent
pairs. No fuzzy near-match, no partial correlation - this table is sorted
by card id, full stop, same as everything else already ruled out.

**What was tried and ruled out beyond this:** a bunch of `.pae` UI-layout
files for the actual card-list screens (`deck_edit_sub_select_card.pae`
and siblings, `card_only_*.pae`, `psocard_memory01_*.pae`, etc.) - no
parser exists for `.pae` in this project, but `tools/ep3-find-card-order.py`
(see below) doesn't need one, and found nothing real in any of them.

## `ep3-dol-order/` - solved

**The real display order lives in `PsoV3.dol`, the game's main executable
- found and fully verified.** `tools/ep3-find-card-order.py` (committed,
not gitignored - see its own docstring) scans a file for a known-correct
card sequence encoded several plausible ways, with a random-shuffle
control built in so a weak encoding (small values, `u8`) can't fake a
match against pure noise - which it initially did, against several `.pae`
files, before the control caught it. Run against `PsoV3.dol` itself, it
found a real hit: a literal array of `u16be` card ids, one every 4 bytes,
at DOL file offset `0x41e31a + 16` (the array's first 4 slots are an
unrelated small table - a different card each from SC/Action/Creature/
Assist - immediately followed by 508 4-byte-aligned card ids, ending
right where `metro_tunnel01.gj` and other map filenames begin).

**Verification, not just a plausible-looking hit:** all 355 previously-
confirmed positions (from the wiki, taverne-oxenfurt, and real screenshots)
land at the exact same position in this array. 355 agreements, 0
disagreements.

**Coverage:** 508 cards - every ITEM/ACTION/CREATURE/ASSIST card, which
is *every collectable card of those types* (508 + the 24 collectable SC
cards = 532, exactly the project's own known collectable-card count). The
only cards missing are the 78 SC cards (both sides) and the ~114
non-collectable ITEM/ACTION/CREATURE/ASSIST cards (boss-only, unused,
promotional) - none of which this array was ever going to need, since SCs
are shown via the character roster, not the card catalog, and
non-collectable cards can't appear in a player's collection to sort in
the first place.

`dol-order-sequence.json`: the raw 508-int array as extracted, kept for
provenance. The actual usable output is `tools/ep3-known-card-order.json`
(508 `{position, id, name}` entries, replacing the old 355 built from fan
sites) - safe to commit, unlike the DOL itself: it's a derived id/position
mapping, the same kind of fact `web/data/ep3-cards.json` already commits
from newserv's table, not a copy of the binary.

**Not yet done:** wiring this into the collection page's "Order" dropdown
as an actual sort option, and deciding what the 78 SC cards + ~114
non-collectable cards should fall back to (id order is the obvious
choice - they were never going to have a real position anyway). See
`project_ep3_true_card_order_unresolved` in memory.
