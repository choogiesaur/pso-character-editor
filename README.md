# PSO Save Editor

A browser-based editor for Phantasy Star Online save files. Everything runs
client-side — no file is ever uploaded anywhere.

## Status

**GameCube (Episode I & II character files): fully supported and verified.**
The encryption, .gci container parsing, and full character struct (name,
class, section ID, level, experience, meseta, stats, inventory, bank, guild
card) are ported directly from [fuzziqersoftware/newserv](https://github.com/fuzziqersoftware/newserv)'s
C++ source and checked byte-for-byte against real save files and newserv's
own expected test output (see `test/`). Every field's offset and size is
known from that source, but a handful of regions (symbol chats, chat
shortcuts, battle/challenge records, choice search config, and a few
genuinely-undocumented `unknown_aN` fields in newserv's own struct) don't
have a semantic decoder in this project yet - `bin/dump-gc-character.js`'s
JSON output includes them as raw hex rather than silently dropping them.

**Dreamcast: container/encryption verified, character data mapped and
confirmed against a real newserv struct.** The .vms container (header
parsing, CRC-16 checksum) and the underlying stream cipher are confirmed
against real files and against
[psotool](https://github.com/p1pkin/psotool)'s independent implementation.
`src/dcCharacter.js`'s layout was originally reverse-engineered blind (at
the time, newserv had no DC `.vms` character parsing at all - only the
in-memory network-protocol structs - and psotool only handles the
encryption/checksum layer), starting from newserv's PC character struct
(PC and DC share the same little-endian "DCPCV3" display-data format) and
verified empirically against a real decrypted DC character. newserv has
since added real `PSODCV1CharacterFile`/`PSODCV2CharacterFile` structs of
its own; this project's real captured saves match `PSODCV1CharacterFile`
exactly (confirmed field-by-field, same total size), which is now the
source of truth and caught two real bugs in the earlier reverse-engineered
layout (see `src/dcCharacter.js`'s file comment for the details). This
covers the checksum, full 30-slot inventory (reusing the same item-decoding
logic as GC - verified across weapon/armor/shield/mag/tool items in a real
save), stats, visual config, level/experience/meseta, a handful of flag/
timestamp fields, the 28-byte `pppUsername`/16-byte `pppPassword` (the
Dreamcast Broadband Adapter's PPP dial-up credentials - confirmed against
newserv's own field names), a 60-slot **bank** (`num_items`/`meseta`/item
array - the same shape GC's own bank uses, just little-endian and 60 slots
instead of 200), the guild card, a 12-entry `symbolChats` array (6 slots
carry the classic PSO V1/V2 default chat-shortcut phrases as real decoded
text, the other 6 share byte-for-byte identical placeholder data), and a
384-byte `questFlagsHex` region right before the bank - confirmed to be
newserv's `QuestFlagsV1` (three 128-byte, 1,024-bit per-difficulty
quest-completion bitmaps), though not decoded into individual flags here -
see `bin/dump-dc-character.js` for the full field list. A 20-entry,
1,280-byte `shortcutsHex` region right after `symbolChats` is confirmed to
be newserv's `SaveFileShortcutEntryDC` array (customizable chat shortcuts -
text/word-select/symbol-chat, tagged by a type field) but isn't decoded
per-entry yet; it's empty in this project's own committed fixture, but has
been shown to hold real, sensitive free-form text - including what looked
like a real email address - in an actual online-active character's save,
so this project deliberately leaves it as raw hex rather than decoding and
potentially surfacing that. The DC tab's live editor uses this decoded
struct directly (Details/Inventory tabs, same as GC), not just the JSON
dump tooling - see Usage below. Bank, `symbolChats`, and `shortcutsHex`
don't have dedicated editor UI, so they're only reachable through the JSON
dump (`bin/dump-dc-character.js`); there's no raw hex editing in the web UI.

**Episode III: C.A.R.D. Revolution: card collection, decks and battle levels.**
`PSO3_CHARACTER` uses the same outer GameCube save cipher as Episodes I & II,
but a completely different character struct (`src/ep3Character.js`, ported from
newserv's `PSOGCEp3CharacterFile` and `Episode3::PlayerConfig`). The card
collection carries a second layer of obfuscation on top of the save
encryption - a byte-wise XOR against an LCG keystream, one of several
anti-memory-editing measures in that game - which `applyTrivialCipher` undoes
and reapplies, refreshing the game's own (buggy, faithfully reproduced) count
checksums on write. Editing happens on its own page (`web/ep3.html`); the
Ep3 character's own stats/inventory aren't decoded, only the card-game side.
See `docs/ep3-card-images.md` for where the card artwork lives on the disc.

GC Guild Card files and PSOBB are not supported (different structs /
different cipher).

## Running it

This is a plain set of ES modules with no build step, but browsers block
`file://` module imports, so serve the directory over HTTP. Serve from the
**project root**, not `web/` — `web/app.js` imports from `../src/`, which is
outside `web/` and most static servers (including Python's) refuse to serve
paths that traverse above the directory they were started in:

```sh
python3 -m http.server 8000
# or: npx serve .
```

Then open `http://localhost:8000/web/`.

## Getting a save file off real hardware

If you don't already have a `.gci`/`.vms` file pulled off a real console:

- [docs/getting-gamecube-saves.md](docs/getting-gamecube-saves.md) — GCMM/Swiss, and how to get homebrew running
  in the first place.
- [docs/getting-dreamcast-saves.md](docs/getting-dreamcast-saves.md) — Brook Wingman SD, DreamShell, or dcdrop over
  a Broadband Adapter.

The same two guides are also available as standalone HTML pages (`docs/getting-gamecube-saves.html` /
`docs/getting-dreamcast-saves.html`), linked directly from the web editor's upload panel.

## Usage

The upload panel has two side-by-side drop zones, GameCube and Dreamcast,
purely to keep things organized - which one you drop into doesn't actually
gate anything, since which platform a file is and which role each GC file
plays (system/character/guild card) are all detected automatically from
file contents, not extension or which zone received it (drop a DC file on
the GC zone and it still correctly lists itself under Dreamcast). A
**Clear loaded files** button at the bottom of the panel resets everything
back to empty, after confirming, since it discards any edits you haven't
downloaded yet.

PSO GC stores three separate files per memory card slot: a **system** file
(unencrypted; holds the encryption seed), a **character** file, and a guild
card file. Drop the system file and the character file together and it
decrypts automatically; if you only have the character file, enter its
round-1 seed as hex instead.

Once a GC character file loads: a horizontal tab strip across the top
switches between the 4 character slots (the character-file container has
physical room for 7, matching the struct newserv shares across platforms,
but GC itself only ever shows/uses 4 per memory card block), and a vertical
tab list (Details / Inventory / Bank) switches sections for the selected
character.

Level and experience are linked (PSO's level-up thresholds come from a
fixed table, not a formula — see `src/levelExp.js` for where that table came
from and its confidence caveats): changing level snaps experience to that
level's minimum, and changing experience recomputes the level.

Inventory (30 slots) and bank (200 slots) only list the slots that actually
hold an item - there's no "number of items" field, and no need to scroll
past dozens of blank rows either. A "+ Add item…" button at the end of the
table opens the same item-picker dialog against the next free slot; the
edit (pencil) and delete (trash) icons at the start of each row change or
remove what's there. The actual stored count and packing are recomputed
automatically at download time, since the save format requires items packed
contiguously from slot 0 with no gaps.

Real save files can carry inert leftover item bytes past the game's own
item count (items moved/removed without the trailing bytes being zeroed) -
`present`-flagged slots the actual game itself never reads, since every
inventory lookup in newserv is bounded by `x < num_items`. This editor
clears that leftover data once, at load time (`discardStaleSlotsBeyondCount`
in `src/gcCharacter.js`), so it can't resurface as phantom duplicate items or
get baked into the save by the auto-compaction above. Confirmed against this
project's own fixture file: 3 of its 4 characters had this stale data,
including one case where it looked like a fully-equipped duplicate mag.

Inventory also shows an **Amount** column for stackable tools (Monomate,
Antidote, and similar) - unlike bank items, inventory items have no
dedicated amount field; the count is read from the tool's own item data.
Different tool types cap at different stack sizes (most consumables at 10,
one-per-slot items like tech disks/Scape Dolls at 1, Photon Drops uniquely
at 99 - see `TOOL_MAX_STACK_SIZES` in `src/itemDetails.js`, ported from
newserv's `DEFAULT_TOOL_LIMITS_V3_V4`), which the input enforces. A **Type**
column (Weapon/Armor/Shield/Unit/Mag/Tool/Meseta) follows Amount in both
tables.

Equipping a weapon, armor, shield, or mag (the "Equipped" checkbox) enforces
the same rule the game does (ported from newserv's
`PlayerInventoryT::equip_item_index`/`unequip_item_index`): checking it
auto-unchecks any other equipped item of that same kind, since only one of
each can be worn at once — checked against a real character's save, which
had exactly one of each equipped and no units. Units are the exception: up
to 4 can be equipped simultaneously, each tracked by its own slot index
(0-3) stored in the unit's own item data rather than by inventory position,
and unequipping armor also unequips any units riding on it (units need
armor worn to function). Attempting to equip a 5th unit is refused.

Each item slot has an "Edit item…" button opening a dialog
(`web/itemEditor.js`) with a category-grouped, searchable picker (Weapons /
Armor / Shields / Units / Mags / Tools) to change what the slot holds, plus
structured fields for that item's instance-specific data where the format is
well enough understood:

- **Weapons**: grind, unidentified flag, special attack (with real names),
  and up to 3 of the 5 percentage bonuses (Native/A.Beast/Machine/Dark/Hit%).
  **S-rank weapons** get their own special-ability list and their packed
  8-character custom name instead (`src/itemDetails.js` — the name decode
  was verified against a real player's weapon from a real save file). The
  raw item-name table has one row per special-ability ID (17 of them) for
  every S-rank weapon family, all sharing the same base name — the picker
  collapses these to one entry and labels it "(S-rank)" so it doesn't look
  like an ordinary duplicate, and both the picker and the inventory/bank row
  show the player's custom name once it's set (e.g. "TWIN (S-rank: ABCD)").
- **Armor/shields**: slot count (armor only), DEF/EVP bonus, unidentified flag.
- **Units**: modifier, unidentified flag.
- **Tools**: stack count. **Tech disks** are a special case: the raw name
  table has one single generic "<TECH-DISK>" entry for all of them (there's
  no per-technique row to look up), so which technique/level a disk actually
  is only exists in its own instance bytes. This editor decodes that
  directly instead (`TechDiskDetailsView`/`techDiskDescription` in
  `src/itemDetails.js`, ported from newserv's `tech_id_to_name` and
  `describe_item`) — inventory/bank rows and the edit dialog show real names
  like "Grants Lv.15" instead of the generic placeholder, and the dialog
  offers a technique dropdown plus a level field instead of a stack count.
- **Mags**: DEF/POW/DEX/MIND, synchro, IQ, color, photon blasts (with real
  names) — see `src/magStats.js`.

Beyond the S-rank case above, GC's own real name table has several other
items that share one display name with no other field to distinguish them -
e.g. 6 different shields all named just "Barrier" (their neighboring IDs
each get a unique name like "Core Shield"/"Giga Shield"), and all 6 AGITO
weapon variants sharing the name "AGITO". These aren't picker duplicates or
data errors - they're genuinely different catalog items, verified against
GC's own name table (`web/data/item-names.json`, sourced from newserv's
`names-v3.json`). `ambiguousNameHexes` (`web/itemSearch.js`) flags any hex
identifier whose name collides with another item in the same category
(S-rank weapons excluded, since those already have a real disambiguator);
the picker, the "Current item" label, and the inventory/bank row all append
the item's own hex ID for these (e.g. "AGITO [001003]") so a choice that
actually matters doesn't look like an arbitrary, indistinguishable pick.

The picker also labels items that don't exist on Dreamcast with "(GC only)"
- confirmed real GC-exclusive content (mostly Episode II items and the
S-rank weapon families, none of which existed pre-GC), not a guess: newserv
ships a separate, smaller DC/PC-era name table
(`web/data/item-names-dc.json`, from its own `names-v2.json` - 547 items
vs GC's 1262) and `isGcExclusive` (`web/itemSearch.js`) checks whether a
given item's hex ID appears there. S-rank weapons are always labeled
GC-only regardless of what that check says about their specific
representative hex, since the picker's S-rank family dedup always
represents a family by its ordinary (non-S-rank) row - which does
legitimately exist on DC as a plain weapon (e.g. "TWIN" the ordinary weapon
kind) - but the S-rank *customization* that entry actually exists to offer
(custom name, special-ability list) doesn't exist on DC at all, confirmed
against DC's own table: zero S-rank rows for any weapon family, only
ordinary ones.

Instead of raw `data1`/`data2` hex, a **Details** column shows a short text
summary of the same instance-specific fields the dialog above exposes as
controls (`web/itemDetailsSummary.js`) - e.g. a weapon shows its grind and
non-zero percentage bonuses ("+34, A.Beast +25%, Machine +15%, Dark +55%"),
an armor/shield shows slots/DEF/EVP, a mag shows level/stats/synchro/IQ/
photon blasts - every value its own comma-separated entry, never
slash-joined. Tools (including tech disks) and meseta show nothing extra there,
since their one relevant value already has its own column (Amount/Item
name/Meseta). Still read-only, for the same reason data1/data2 always were:
real edits go through the "Edit item…" dialog, since hand-editing easily
produces a byte pattern the game doesn't recognize as valid. There's no
`id` field at all: it's a transient per-item instance ID the server
completely reassigns every time a character joins a lobby or game
(newserv's `Lobby::assign_inventory_and_bank_item_ids`), so whatever's
stored in the save file has no effect on anything.

Dreamcast recovers its own encryption seed from the save, so nothing needs
to be entered (the seed field stays available as a fallback). It then shows
the same kind of vertical-tab layout GC does: Details
(name, class, section ID, meseta, play time, level/experience, stats, guild
card number, and the two online-mail identity fields) and Inventory
(identical item picker/Details-column/equip behavior to GC's, since it's the
same underlying item format). There's no raw hex editing tab - anything not
decoded into a field stays reachable only through the JSON dump
(`bin/dump-dc-character.js`), not the live editor. Unlike GC there's no
multi-character tab strip - DC .vms files hold one character each. There's
also no dedicated Bank tab yet even though the bank is decoded (see Status
above) - it's reachable via the JSON dump only, not the structured
Inventory-style view GC's bank gets.

## Running the test suite

Requires Node.js (18+):

```sh
npm test
```

Most tests read the project's own fixture files committed in `test/gc/`
(`gc-character-fixture.gci`/`gc-system-fixture.gci`) and `test/dc/`
(`dc-character-fixture.vms`) — real save data with every character name,
account identifier, and other personal field replaced with generic
placeholders before being committed (see the git history for how). A couple
of tests (`test/gc/gci.test.js`, `test/dc/vms.test.js`) additionally read
real fixture files that ship inside the `newserv` checkout this was
developed against, rather than duplicating that copyrighted save data into
this repo — see those files for the path. Tests that aren't specific to
either platform (item data, mag stats, level/experience, item search) stay
directly under `test/`; `npm test` (`node --test`) relies on Node's own
recursive test-file discovery, so nothing needs to enumerate the
subdirectories explicitly.

`npm test` runs in Node against `src/`, so it can't reach the browser-only
Episode III page. That has its own headless-browser smoke test, which serves
the repo, loads the scrubbed Ep3 fixture pair through the real file input and
asserts what rendered:

```sh
node tools/ep3-web-smoke.mjs   # needs chromium-browser on PATH
```

It prints a JSON report; `jsErrors` must be empty. Among other things it does
a full save round trip through the real page - edit a card count, click the
actual download button, capture the file it produces, and feed that file back
into the file input - so `roundTripOk` must be `true`.

One thing worth knowing before reading a diff of two saves: a downloaded file
is never byte-identical to the one loaded, and that is correct. The game
rerolls a random round-2 encryption seed into the last four bytes on every
save and recomputes the CRC-32 at offset 0 over the result, so those eight
bytes change every time while the save content between them stays put.

## Layout

- `src/` — platform-agnostic core (works in browser or Node): encryption,
  container parsing, struct field maps.
- `web/` — the browser app (`index.html` / `app.js` / `style.css`). Every
  page (the editor, the seed finder, and the two `docs/getting-*-saves.html`
  guides) also loads `style-ragol.css` - a black/navy/cyan CRT scanline look
  modeled after ragol.co.uk and forums.ragol.co.uk, layered as an override on
  top of `style.css` rather than a separate copy of it, since nearly
  everything already flows through that file's `--*` custom properties. It's
  the only theme; there's no toggle or light-mode fallback. `style.css`
  itself is unmodified by this.
- `test/` — Node test-runner tests, verified against real save files, plus
  the (scrubbed) fixture files themselves. `test/gc/` and `test/dc/` hold
  each platform's own tests and fixtures; tests that exercise shared,
  platform-agnostic code (items, mags, level/experience) stay directly
  under `test/`.
- `bin/` — standalone CLI scripts:
  - `dump-gc-character.js` / `dump-dc-character.js` decrypt a save and print
    its fully decoded structure as JSON (see `src/gcCharacter.js`/
    `src/dcCharacter.js` for what's decoded vs. still raw hex).
  - `find-dc-seed.js` searches for a DC save's round-1 seed by brute force.
    PSO's "serial number" isn't an arbitrary 32-bit value - psotool (see
    Status above) reveals it's the product of 3 specific primes run through
    a nibble-substitution cipher, which shrinks that space by about 80x
    versus a blind 2^32 search. Tries the generated space first, falls back
    to a blind full-space search, and checkpoints progress every 15s to
    `<path>.seed-checkpoint.json` so an interrupted run resumes.

    Mostly superseded by `src/dcSeedRecovery.js`, which derives the seed
    directly from the ciphertext in about 50ms and needs no search at all.
    Searching also cannot succeed on every save: the cipher takes two
    independent seeds - one for the byte-shuffle table, one for the round-1
    keystream - and where a console's two values differ, a 32-bit search
    covers only the diagonal of a 64-bit space. See
    `tools/dc-seed-recovery/README.md`.
  - `list-vmu-files.js` / `extract-vmu-file.js` (see `src/vmu.js`) read a
    raw 128KB Dreamcast VMU flash image - a whole memory unit, not a single
    save - list its directory contents, or pull one named file out of it as
    a standalone `.vms`-shaped file (root block → FAT → directory → block
    chain, not just concatenating bytes). Extracting and decoding a
    character from a raw VMU image:
    ```sh
    node bin/extract-vmu-file.js <vmu-image>.bin PSO______SYS character.vms
    node bin/dump-dc-character.js character.vms --seed=<hex-seed>
    ```
    (`find-dc-seed.js` above finds `<hex-seed>` if it isn't already known.)
  - `pair-gc-saves.js <directory>...` works out which GC SYSTEM file's seed
    actually decrypts which CHARACTER file in a pile of `.gci` files, by
    content rather than filename/folder layout - useful when backups have
    been reorganized and it's no longer obvious what pairs with what.
