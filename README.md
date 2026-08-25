# PSO Save Editor

A browser-based editor for Phantasy Star Online save files. Everything runs
client-side — no file is ever uploaded anywhere.

## Status

- **GameCube (Episode I & II):** fully supported — name, class, section ID,
  level, experience, meseta, stats, inventory, bank, guild card.
- **Dreamcast:** fully supported — same fields as GC, plus DC-specific data
  (PPP dial-up credentials, bank, guild card, symbol chats).
- **Episode III: C.A.R.D. Revolution:** card collection, decks, and battle
  levels. The Ep3 character's own stats/inventory aren't decoded, only the
  card-game side — its own page, `web/ep3.html`.
- **Not supported:** GC Guild Card files, PSOBB (different structs/cipher).

See [TECHNICAL.md](TECHNICAL.md) for what's verified against real saves vs.
still raw hex, and where each platform's implementation came from.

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

Level and experience are linked: changing level snaps experience to that
level's minimum, and changing experience recomputes the level.

Inventory (30 slots) and bank (200 slots) only list the slots that actually
hold an item - there's no "number of items" field, and no need to scroll
past dozens of blank rows either. A "+ Add item…" button at the end of the
table opens the same item-picker dialog against the next free slot; the
edit (pencil) and delete (trash) icons at the start of each row change or
remove what's there. The actual stored count and packing are recomputed
automatically at download time, since the save format requires items packed
contiguously from slot 0 with no gaps.

Inventory also shows an **Amount** column for stackable tools (Monomate,
Antidote, and similar) - unlike bank items, inventory items have no
dedicated amount field; the count is read from the tool's own item data.
Different tool types cap at different stack sizes, which the input
enforces. A **Type** column (Weapon/Armor/Shield/Unit/Mag/Tool/Meseta)
follows Amount in both tables.

Equipping a weapon, armor, shield, or mag (the "Equipped" checkbox) enforces
the same rule the game does: checking it auto-unchecks any other equipped
item of that same kind, since only one of each can be worn at once. Units
are the exception: up to 4 can be equipped simultaneously. Attempting to
equip a 5th unit is refused.

Each item slot has an "Edit item…" button opening a dialog with a
category-grouped, searchable picker (Weapons / Armor / Shields / Units /
Mags / Tools) to change what the slot holds, plus structured fields for
that item's instance-specific data: grind/special attack/percentage bonuses
for weapons (S-rank weapons get a custom name and special-ability list
instead), slot count/DEF/EVP for armor and shields, modifier for units,
stack count for tools (tech disks get a technique + level picker instead),
and DEF/POW/DEX/MIND/synchro/IQ/color/photon blasts for mags. See
[TECHNICAL.md](TECHNICAL.md) for exactly what each of those fields decodes
and how it was verified.

Some items share one display name with no other field to distinguish them
(several different real, distinct catalog items - not picker duplicates or
data errors). Where that happens, the picker and the inventory/bank row
append the item's own hex ID (e.g. "AGITO [001003]") so a choice that
actually matters doesn't look like an arbitrary, indistinguishable pick.
The picker also labels items that don't exist on Dreamcast with "(GC
only)". Both are explained in [TECHNICAL.md](TECHNICAL.md).

Instead of raw `data1`/`data2` hex, a **Details** column shows a short text
summary of the same instance-specific fields the edit dialog exposes as
controls (grind and bonuses for a weapon, slots/DEF/EVP for armor, etc.) -
still read-only, since real edits go through the "Edit item…" dialog.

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
also no dedicated Bank tab yet even though the bank is decoded - it's
reachable via the JSON dump only, not the structured Inventory-style view
GC's bank gets.

## Development

```sh
npm test                       # Node test suite (18+)
node tools/ep3-web-smoke.mjs    # Episode III headless-browser smoke test (needs chromium-browser on PATH)
```

See [TECHNICAL.md](TECHNICAL.md) for what the tests cover, how the fixture
files were produced, the CLI tools in `bin/`, and the project layout.
