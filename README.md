# PSO Save Editor

A browser-based editor for Phantasy Star Online save files. Includes stats, material, inventory, and flag setting + save encryption. Everything runs
client-side - no file is ever uploaded anywhere. 

Originally forked from: [pso-character-editor](https://github.com/decswxaqz/pso-character-editor) by [decswxaqz](https://github.com/decswxaqz)

## Status

- **Dolphin memory cards (`.raw`):** drop in a whole card; the PSO system and
  character files are found on it, and you download the whole card back. Works
  in both the Episode I & II and Episode III editors.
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

Playing on Dolphin? Skip this section and load its `.raw` memory card directly (see
[docs/usage-episode-1.md](docs/usage-episode-1.md#dolphin-memory-cards-raw)).

If you don't already have a `.gci`/`.vms` file pulled off a real console:

- [docs/getting-gamecube-saves.md](docs/getting-gamecube-saves.md) — GCMM/Swiss, and how to get homebrew running
  in the first place.
- [docs/getting-dreamcast-saves.md](docs/getting-dreamcast-saves.md) — Brook Wingman SD, DreamShell, or dcdrop over
  a Broadband Adapter.

The same two guides are also available as standalone HTML pages (`docs/getting-gamecube-saves.html` /
`docs/getting-dreamcast-saves.html`), linked directly from the web editor's upload panel.

## Usage

- [docs/usage-episode-1.md](docs/usage-episode-1.md) — the GameCube/Dreamcast character editor (Episodes I & II):
  loading a save, navigating a character, inventory/bank, and editing items.
- [docs/usage-episode-3.md](docs/usage-episode-3.md) — the Episode III card and deck editor: the card collection
  page, card details, the ability glossary, the range reference page, and building decks.

## Development

```sh
npm test                       # Node test suite (18+)
node tools/ep3-web-smoke.mjs    # Episode III headless-browser smoke test (needs chromium-browser on PATH)
```

See [TECHNICAL.md](TECHNICAL.md) for what the tests cover, how the fixture
files were produced, the CLI tools in `bin/`, and the project layout.
