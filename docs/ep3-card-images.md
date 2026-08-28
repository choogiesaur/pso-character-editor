# Episode III card data and card images

Where the card definitions and the card artwork actually live, and what it
would take to use them. Findings verified against a real PAL disc image and
newserv's own source; nothing here is guessed.

## Card definitions (names, stats, rarity) — done, in the repo

`web/data/ep3-cards.json` holds all **700** card definitions: ID, name, type,
rank, cost, and HP/AP/TP/MV where the card has them.

It was generated from newserv's `show-ep3-cards` output, which reads
`system/ep3/card-definitions.mnr` — the game's own card table, which newserv
ships. Same provenance as this project's existing Episodes I & II item-name
tables (see `LICENSE.md`).

Two things worth knowing about card IDs:

- **They're hexadecimal in newserv's output.** `Card: 000A "Handgun"` is card
  10, not card A-as-decimal. Card IDs run 1–739 (`0x2E3`).
- The save's `card_counts` array is 1000 bytes even though IDs stop at 739 —
  newserv notes the game sized it for its checksum logic, not for the real
  card count.

### Cards you can't obtain in normal play

223 of the 700 have every drop entry set to `FORBIDDEN`, meaning nothing in
the game's own drop tables can ever give them. That set is flagged as
`"undroppable": true` in the JSON. It covers promotional and download-only
cards alongside the story-character cards, which are granted rather than
dropped, so treat the flag as "not obtainable from drops" rather than strictly
"download-only".

newserv also ships client patches that speak to this directly —
`system/client-functions/Episode3/AllCards.s`, `VIPCard.s` and
`ReplacePinzCards.s` — which is where to look for how the download-only cards
were distributed.

## Card images — extracted

`tools/ep3-extract-card-images.py` does the whole chain in one pass. Point it at
a `cardtex_full.afs` pulled off your own disc using `dolphin-tool` — the
command-line utility that ships with the [Dolphin](https://dolphin-emu.org/)
GameCube/Wii emulator, installed alongside the regular `dolphin-emu` binary:

```sh
dolphin-tool extract -i "PSO Episode III.rvz" -s cardtex_full.afs -o ./out
python3 tools/ep3-extract-card-images.py out/files/cardtex_full.afs web/assets/images/ep3-cards/
```

That produces **4,986 PNGs** (~188 MB). All 700 cards in `ep3-cards.json` get an
image; the ~84 extra images are ID slots with no card definition.

**Under Flatpak** (`org.DolphinEmu.dolphin-emu`), `dolphin-tool` isn't a bare
executable on `PATH` — it has to be invoked through `flatpak run`'s
`--command=` flag instead:

```sh
flatpak run --command=dolphin-tool org.DolphinEmu.dolphin-emu extract -i "PSO Episode III.rvz" -s cardtex_full.afs -o ./out
```

It also needs filesystem access to the disc image and the output directory
granted first:

```sh
flatpak override --user --filesystem=/path/to/games:ro org.DolphinEmu.dolphin-emu
flatpak override --user --filesystem=/path/to/output org.DolphinEmu.dolphin-emu
```

**The output is gitignored and must stay that way** — it's copyrighted Sega
artwork, kept out for the same reason the disc images and BIOS dumps were. The
editor loads it if present and simply shows nothing if not, so the page works
either way.

### What's on the disc

| File | Size | What |
|---|---|---|
| `cardtex_full.afs` | 71 MB | the card artwork — 4,986 entries |
| `CardPlayerTex.afs` | 1.2 MB | player/character textures |
| `cardtex_disp.GVM` | 4 KB | display atlas |
| `cardtex_gc2d.GVM`, `cardtex_map.gvm` | small | UI/map textures |

### The format chain

`cardtex_full.afs` is a Sega **AFS** archive — magic `AFS\0`, a `uint32` entry
count, then that many `(offset, size)` `uint32` pairs, then the data. Each member
is **PRS-compressed** (Sega's LZ77 variant; the first byte is a control byte, so
members start `3f 47 56 4d…` — a control byte followed by the literals `GVMH`).
Decompressed, each is a **GVM** texture archive wrapping one **GVR** texture.

So: AFS → PRS → GVM → GVR → PNG.

The card art is all GVR data format `0x0E` (**CMPR**, the GameCube's DXT1
variant: 8×8 blocks of four 4×4 sub-blocks, RGB565 endpoints big-endian). The
script also handles RGB565, RGB5A3 and ARGB8888 for the other texture types.

The PRS decompressor here was checked byte-for-byte against newserv's own
`decompress-prs` on a random sample of members — worth keeping if that code is
ever changed.

### Naming and layout

The filenames are the textures' own internal names, and the numeric part is a
**3-digit decimal card ID** matching `ep3-cards.json`. The extractor sorts the
output by what each texture actually is:

| Directory | Count | What it is |
|---|---|---|
| `full/` | 613 | **512x400 full card faces**, stitched from four quadrant textures |
| `face/` | 784 | ~179x140 card art, one file per card |
| `thumb/` | 784 | ~58x43 thumbnail |
| `back/` | 167 | the shared card back |
| `art/` | ~50 | character/cut-in art (`A##`, `B##`, `cutin_*`) |

**`C_###_00..03` are quadrants of one full-size card, not separate textures** -
`00` top-left, `01` top-right, `02` bottom-left, `03` bottom-right. They are
stitched before trimming; trimming the quadrants individually misaligns the
seams. The `A##_##`/`B##_##` character art uses the same quadrant layout.

Not every card has a full-size face. Story-character (SC) cards carry the
shared card back in the `C_` series instead, which the extractor detects by its
four quadrants being pixel-identical (a real card's quadrants always differ) and
routes to `back/`. The editor falls back to `face/` for those, so every card
still shows its own art.

Spot-checked against the card table: `L_001` is Orland, `L_002` is Kranz,
`L_010` is a Handgun, and `full/C_009` is the Saber - matching card IDs 1, 2, 10
and 9 exactly.

The `L_`/`M_` naming also matches what newserv's own card browser expects in a
`system/ep3/cardtex` directory (`Main.cc` reads the ID as
`stoull(filename.substr(2, 3), nullptr, 10)`).
