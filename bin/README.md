# CLI tools

Standalone Node scripts for inspecting and decoding save files from the
command line, outside the web editor. All of these are read-only - none of
them writes to an input save/card/disc image - except where noted.

## `dump-gc-character.js`

Decrypts a GameCube system+character `.gci` pair and prints the full
character file as JSON.

```sh
node bin/dump-gc-character.js <system.gci> <character.gci> [--seed=HEX]
```

- `<system.gci>` / `<character.gci>` — the paired save files. If you only
  have the character file, pass its round-1 seed directly instead:
  `node bin/dump-gc-character.js <character.gci> --seed=HEX`.
- `--seed=HEX` — the round-1 seed in hex, when not passing a system file.

## `dump-dc-character.js`

Decrypts a Dreamcast `.vms` character save and prints the decoded character
data as JSON.

```sh
node bin/dump-dc-character.js <character.vms> --seed=HEX
```

- `<character.vms>` — the save file.
- `--seed=HEX` — the round-1 seed in hex. Not stored in the file itself; use
  `find-dc-seed.js` if you don't already have it.

## `dump-gc-guild-cards.js`

Decrypts a GameCube guild card file (`PSO_GUILDCARD`) and prints the address
book it holds.

```sh
node bin/dump-gc-guild-cards.js <card.raw | guildcard.gci> [--system=<system.gci>] [--seed=HEX] [--json] [--all]
```

- `<card.raw | guildcard.gci>` — either a raw memory card image (e.g.
  Dolphin's "Emulated Card 01.raw", or a real card dump) or a single loose
  guild card `.gci`. A card image is searched automatically for its paired
  system file; a loose `.gci` needs one of the two seed options below.
- `--system=<system.gci>` — the paired system file, when passing a loose
  guild card `.gci` (GC guild cards are encrypted with the system file's
  creation timestamp, so it has to be available one way or another).
- `--seed=HEX` — the seed directly, if already known, instead of `--system`.
- `--json` — machine-readable output instead of the text listing.
- `--all` — include empty card slots (skipped by default).

## `dump-dc-guild-cards.js`

Decrypts a Dreamcast guild card file (`PSO______GCD` on V1, `PSO______2GC`
on V2) and prints the address book it holds.

```sh
node bin/dump-dc-guild-cards.js <vmu.bin | guildcard.vms> [--seed=HEX] [--json] [--all]
```

- `<vmu.bin | guildcard.vms>` — either a whole 128KB VMU image or a single
  extracted guild card `.vms`. Given a VMU image, the character save on the
  same card is also read to pin down the console's serial number exactly.
- `--seed=HEX` — overrides the seed, which is otherwise recovered
  automatically from the save. Only needed if the character save is missing
  and recovery fails for some other reason.
- `--json` — machine-readable output instead of the text listing.
- `--all` — include empty card slots (skipped by default).

## `find-dc-seed.js`

Finds the round-1 seed (the PSO account's serial number) for a DC `.vms`
character save.

```sh
node bin/find-dc-seed.js <character.vms> [options - see the file's own header]
```

Tries direct recovery from the ciphertext first (milliseconds, works for the
great majority of saves), falling back to a brute-force search only if that
fails - which itself can only ever succeed on saves where the console's two
internal seed values happen to coincide. See the script's header comment and
`tools/dc-seed-recovery/README.md` for the full story.

## `list-vmu-files.js`

Lists every file in a raw 128KB Dreamcast VMU flash image.

```sh
node bin/list-vmu-files.js <vmu-image>
```

- `<vmu-image>` — a raw 128KB VMU dump (`.VMU`/`.bin`/`.vmd` extensions all
  hold the same format). Prints the parsed directory as JSON.

## `extract-vmu-file.js`

Extracts one file from a raw 128KB VMU image and writes it out as a
standalone `.vms`-shaped file - the same bytes a real console's own file
manager would give you.

```sh
node bin/extract-vmu-file.js <vmu-image> <filename> <output-path>
```

- `<vmu-image>` — the source VMU image.
- `<filename>` — the exact on-card filename (e.g. `PSO______SYS`), trailing
  nulls/spaces trimmed. Run `list-vmu-files.js` first if you're not sure of it.
- `<output-path>` — where to write the extracted file.

## `pair-gc-saves.js`

Given one or more directories of GC `.gci` files, works out which SYSTEM
file's seed actually decrypts which CHARACTER file, by content rather than
filename or folder layout.

```sh
node bin/pair-gc-saves.js <directory> [<directory> ...]
```

- `<directory>` — one or more directories to scan recursively for `.gci`
  files. Useful when memory card backups have been split, renamed, or
  reorganized and it's no longer obvious what pairs with what.

## `gdi-track-to-iso.js`

Converts a GD-ROM data track referenced from a Dreamcast `.gdi` file into a
standalone, mountable ISO9660 image (strips raw 2352-byte CD-frame padding if
present, and rewrites absolute GD-ROM LBAs into track-relative ones). **Writes
a new output file**; the input track and `.gdi` are untouched.

```sh
node bin/gdi-track-to-iso.js <game.gdi> <output.iso> [track-number]
```

- `<game.gdi>` — the source `.gdi` file (the actual track data files it
  references must sit alongside it).
- `<output.iso>` — path to write the resulting ISO9660 image to.
- `[track-number]` — which track to convert; defaults to the last data track
  in the `.gdi`, which is the GD-ROM high-density area (the real game
  filesystem) on every disc seen so far.
