# Using the Episode III editor

Covers `web/ep3.html`, the separate card collection and deck editor for
Episode III: C.A.R.D. Revolution. See
[usage-episode-1.md](usage-episode-1.md) for the Episode I & II character
editor.

## Loading a save

- **Drop the PSO3_SYSTEM and PSO3_CHARACTER files together** - same outer
  GameCube cipher as Episodes I & II, so it needs both files the same way.
- **Or drop a whole Dolphin `.raw` memory card** - both files are found on it,
  and the download is the whole card. See
  [Dolphin memory cards](usage-episode-1.md#dolphin-memory-cards-raw) for how
  to put it back.
- **A character tab strip switches between character slots** if the file
  holds more than one.

- **Export character / Import into slot N** save or replace one character as
  a `.psochar` file, decks and card collection included. See
  [Exporting and importing a character](usage-episode-1.md#exporting-and-importing-a-character).

## The card collection page

- **A filter bar narrows the grid**: a text search (name, ability, or card
  ID), plus chip rows for **Rank**, **Type**, **Cost**, **Chains on**
  (connection colour), and **Targeting** (single target / multiple targets
  / everyone / block / special / passive), and an ability dropdown that
  matches every spelling a card uses for that ability, not just the
  canonical one.
- **An Order dropdown controls how the grid is sorted**: **Game order**
  (the real in-game catalog position - found directly in the game's own
  executable, covers 508 of the 532 collectable cards; the rest sort by
  card number after those), Card type then number, Card number, or Name.
- **Each card tile has its own Qty box** - type a number directly rather
  than opening a dropdown.
- **"Give [n] of each shown" / "Remove all shown"** apply to whatever the
  current filters leave visible, not the whole collection - a quick way to
  bulk-fill or clear a specific subset (e.g. every N-rank sword).
- **Rare cards (S, SS, E rank) are tracked by a 450-slot token list as well
  as by their count** - the game recounts them from it, so this editor
  rewrites both together and automatically trims rare-card counts back
  down if an edit would overrun the 450-slot limit. The current usage is
  shown as its own line above the grid.
- **A deck warning appears if a collection edit would break an existing
  deck** - the game deletes a deck outright if it no longer owns enough of
  what that deck uses, with no more warning than "The corrupt or
  compromised Deck has been deleted." A **"Top up collection for
  decks"** button appears alongside the warning to restore exactly what's
  short.
- **Boss, unused, and placeholder "???" card slots are collapsed into their
  own "Cards you can't collect" section** below the main grid, rather than
  mixed into it or hidden entirely.

## The card detail overlay

Click any card tile to open it.

- **Shows the card rendered in the game's own style** - rank badge, cost
  pips, connection colours on each edge, and the attack range grid overlaid
  on the art.
- **Usable when / You hold / Target facts**: any equip restriction the card
  has (e.g. "Ranger-class characters"), how many copies you own, and
  whether it attacks a single target, multiple targets, everyone, blocks,
  is a special assist effect, or is passive.
- **A Rank section only appears when this save marks the card for offline
  downranking** - most cards play at the same rank online and offline, so
  it stays hidden the rest of the time.
- **Click a connection colour** to see every other card that chains on it.
- **"View full size"**, or clicking the art itself, opens the full-resolution
  card image.
- **"Open full ability glossary"** jumps to the full glossary from whichever
  card is open.

## The ability glossary

- **Searchable list of every ability**, each showing how many cards actually
  have it.
- **A "varies by card" tag** appears where the same ability's numbers differ
  from card to card (e.g. a fixed-damage ability that's 6 damage on one card
  and 1 on another) - the glossary won't show one card's number as if it
  were a fact about the ability itself.
- **Click an ability's card count** to see exactly which cards have it.

## The range reference page

A separate page (**"Range reference"** in the left-hand navigation) listing
every distinct attack-range shape in the card table.

- **Grouped by exact grid shape**, with a single/multiple/everyone hit-type
  breakdown and picture examples for each.
- **Only shows shapes and examples a player can actually obtain** - a
  boss-only or unused card is never shown as "the" example of what a shape
  looks like.
- **Click a hit-type count** (e.g. "Multiple targets: 16") to see exactly
  which cards it refers to.

## The decks page

- **A deck chooser switches between saved decks** (tabs, or a dropdown once
  there are more than a handful).
- **"New deck"** picks the first unused of the save's 25 deck slots, and
  asks for a name and which story character (SC) card to build around -
  every SC card the game defines is offered, not just ones you own, since
  the game doesn't check ownership for the SC slot the way it does for the
  rest of the deck.
- **"Delete deck"** clears a deck back to empty, after confirming.
- **A composition panel above the deck grid** shows the type breakdown
  (Weapon/Action/Assist/Creature) and sub-type breakdown (Sword, Gun, Cane,
  Attack, Defense, …) as bars, plus the average cost and how many cards sit
  at each cost.
- **The left-hand grid is the deck itself.** The first card is always the
  SC card - it can't be reordered or removed. Every other card has a
  **Remove** button, and can be dragged to a new position; a dashed
  placeholder shows where it will land.
- **The right-hand grid is every card you own that could go in this deck**,
  with the same filter bar as the collection page. Each has an **Add**
  button, which is **disabled with a tooltip explaining why** whenever
  adding that card isn't actually legal right now - the deck's already at
  its 30-card limit, this SC can't equip it (e.g. a Ranger-only weapon
  under a Hunter-class SC), you don't own enough copies, or the game's own
  deck rules forbid it (more than 3 copies, an item card under an Arkz-side
  SC, a creature card under a Hunters-side SC).

## Saving

The download button re-encrypts the save and recomputes its checksums,
including rebuilding the rare-card token list to match whatever the
collection counts were edited to. It then asks where to save; see
[Choosing a file name](usage-episode-1.md#choosing-a-file-name).
