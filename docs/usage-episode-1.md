# Using the Episode I & II editor

Covers the GameCube and Dreamcast character editor - both platforms share
the same underlying item format, so this one guide covers both. See
[usage-episode-3.md](usage-episode-3.md) for the separate Episode III card
and deck editor.

## Loading a save

- **The two drop zones (GameCube and Dreamcast) are just for organization**
  - which one you drop into doesn't gate anything. Platform, and which
  role each GC file plays (system/character/guild card), are detected from
  file contents, not extension or which zone received it - drop a DC file
  on the GC zone and it still correctly lists itself under Dreamcast.
- **Clear loaded files** resets everything back to empty, after confirming,
  since it discards any edits you haven't downloaded yet.
- **PSO GC stores three separate files per memory card slot**: a system
  file (unencrypted; holds the encryption seed), a character file, and a
  guild card file. Drop the system file and the character file together
  and it decrypts automatically; if you only have the character file,
  enter its round-1 seed as hex instead.
- **Dreamcast recovers its own encryption seed from the save** - nothing
  needs to be entered (the seed field stays available as a fallback).

## Dolphin memory cards (.raw)

- **Drop the whole `.raw` card** and the PSO system and character files are
  found on it and decrypted. Real-hardware dumps of a whole card work too.
- **If the card holds more than one matching save** (two regions, say), a
  dropdown next to the file name picks which one to edit.
- **The download is the whole card**, named `<card>-edited.raw` by default, with only the
  character file changed. To use it:
  1. Stop the game in Dolphin first - it keeps the card in memory while
     running and would overwrite your changes.
  2. Back up the original card.
  3. Rename the edited card to the original's exact name and put it in its place.
  You can also replace the original directly by picking it in the save dialog
  (see [Choosing a file name](#choosing-a-file-name)). Chrome and Edge refuse to
  do that inside `~/Library` on a Mac, where Dolphin keeps its cards by default.
- **If Dolphin is set to "GCI Folder"** instead of "Memory Card", there is no
  `.raw`; load the separate `.gci` files from that folder.

## Choosing a file name

- **Every download and export opens the system's save dialog**, where you pick
  the folder and type a name, or click an existing file to replace it (it asks
  first). Nothing is written if you cancel.
- **Chrome and Edge do this on their own.** Firefox and Safari need a setting,
  or files go straight to the downloads folder under the suggested name:
  - Firefox: Settings > General > Files and Applications > "Always ask you where
    to save files"
  - Safari: Settings > General > "File download location" > "Ask for each
    download"

## Navigating a loaded character

- **A horizontal tab strip switches between character slots** once a GC
  character file loads - up to 4 of them (the container has physical room
  for 7, but GC itself only ever shows/uses 4 per memory card block).
  Dreamcast `.vms` files hold one character each, so there's no strip there.
- **A vertical tab list switches sections** for the selected character:
  Details / Inventory / Bank, plus Progress on GameCube.

## Exporting and importing a character

- **Export character** (under the character tabs) saves the selected slot,
  including any unsaved edits, as a `.psochar` file. **Import into slot N**
  replaces the selected slot with one, or fills it if it's empty.
- **This works between slots and between cards**, but only within the same
  game: an Episode I & II character can't go into an Episode III save. It's
  available for GameCube only; a Dreamcast `.vms` already holds one character.
- **An import only changes the loaded save.** Download the save or card as
  usual to keep it.
- **This is not the Blue Burst `.psochar`** that newserv and Ephinea use. The
  extension is the same but the format is this editor's own, so neither can
  read the other's files.
- **Treat the file as private.** It's a complete copy, including the guild card number and any saved
  network login, so be careful who you share it with.

### Just the inventory or bank

- **The Inventory and Bank tabs have their own export and import buttons**,
  for `.psoinv` and `.psobank` files. An import replaces everything in that
  inventory or bank, after asking.
- **A `.psoinv` holds items only.** Carried meseta, materials used and
  technique levels stay with the character. Items keep their equipped state
  if the character's class is the same, and arrive unequipped otherwise.
- **A `.psobank` includes the bank's meseta.**
- **These work on Dreamcast too**, but files don't move between the GameCube
  and Dreamcast versions.

## Details tab

- **Level and experience are linked** - changing level snaps experience to
  that level's minimum, and changing experience recomputes the level.
- **Stats follow class and level (GameCube only)**: by default, changing the
  class, level or experience sets every stat to what the game would save: the
  class's base at that level plus 2 per material used, up to the class
  maximum. This replaces hand-edited stats, so make those edits last or untick
  the box. LCK doesn't grow with level.
- **ATA is stored in tenths**, so a normal high-level value is around 1000.

- **Materials (GameCube only)** shows how many HP, TP, Power, Mind, Evade,
  Def and Luck materials the character has used. By default, changing one also
  moves the matching stat by 2 points per material (Power is ATP, Mind is MST,
  Evade is EVP, Def is DFP, Luck is LCK); untick the box to change only the
  count. HP and TP materials never change a stat field, because the saved HP
  doesn't include them.
- **Techniques, appearance and messages (GameCube only)**: technique levels
  (0 = not learned), costume/face/hair/proportions, and the guild card
  comment, auto reply and info board. Nothing here checks what a class can
  legitimately learn or how many materials it may use.

## Progress tab (GameCube only)

- **Highest unlocked difficulty**: the game unlocks a difficulty when a final
  boss (Dark Falz or Olga Flow) is beaten on the one before, so that's what
  changing it sets.
- **Areas, quests and flags are separate for each difficulty**; pick one with
  the tabs.
- **Areas unlocked** are the main transporter's choices. One-player games look
  at whether you reported back on Pioneer 2, and split-screen and online games
  at whether the boss was beaten; ticking an area sets both.
- **Offline quests** can be marked cleared or not. A quest can't just be
  switched to available in Episode I, because the Hunter's Guild counter works
  that out again each time from the quests and areas before it. **Unlock**
  fills those in, which marks the earlier quests as cleared.
- **All story flags** lists every flag, with what's known about it, for changing
  one by itself. The meanings come from the game's own code and scripts, except
  where they say "community notes".
- **Quest counters** are 16 numbers that some quests keep, mostly online ones.

## Inventory and bank

- **Inventory (30 slots) and bank (200 slots) only list the slots that
  actually hold an item**
- **A "+ Add item…" button at the end of the table** opens the same
  item-picker dialog against the next free slot; the edit (pencil) and
  delete (trash) icons at the start of each row change or remove what's
  there.
- **Picking an item fills in its starting values (GameCube only)**, and all of
  them can be changed before saving. Stackable tools start at 1, mags at level
  5 with their form's photon blast, and grind, percentages, bonuses and armor
  slots at 0.
- **The dialog also shows the item's base stats and limits**, such as a
  weapon's ATP or the largest DEF bonus. The game looks base stats up by item
  type, so they aren't in the save and can't be edited. It resets a grind or
  DEF/EVP bonus that's over the limit to 0.
- **Weapons the Tekker hasn't identified have an "Untekked" badge** next to
  their name. The Untekked checkbox in the dialog sets or clears it.
- **Gift-wrapped items have a badge too**, and a checkbox in the dialog.
  Stackable tools can't be wrapped, and an equipped item has to be unequipped
  first. Wrapped mags aren't supported on Dreamcast.
- **A SEALED J-SWORD shows its kills out of the 23,000 it needs**, and the
  dialog can change the count. The count takes one of the weapon's 3
  percentage slots, so it can only have 2 percentages.
- **The stored count and packing are recomputed automatically at download
  time**, since the save format requires items packed contiguously from
  slot 0 with no gaps - you never need to manage slot numbers by hand.
- **Inventory shows an Amount column for stackable tools** (Monomate,
  Antidote, and similar) - unlike bank items, inventory items have no
  dedicated amount field; the count is read from the tool's own item data.
  Different tool types cap at different stack sizes, which the input
  enforces.
- **A Type column** (Weapon/Armor/Shield/Unit/Mag/Tool/Meseta) follows
  Amount in both tables.
- **Equipping a weapon, armor, shield, or mag auto-unchecks any other
  equipped item of the same kind** - only one of each can be worn at once.
  Units are the exception: up to 4 can be equipped simultaneously.
  Attempting to equip a 5th unit is refused.

## Editing an item

Each item slot has an **"Edit item…" button** opening a category-grouped,
searchable picker (Weapons / Armor / Shields / Units / Mags / Tools) to
change what the slot holds, plus structured fields for that item's
instance-specific data:

- **Weapons**: grind, special attack, and up to 3 percentage bonuses.
  **S-rank weapons** get a custom name and special-ability list instead.
- **Armor/shields**: slot count (armor only), DEF/EVP bonus.
- **Units**: modifier.
- **Tools**: stack count. **Tech disks** get a technique + level picker
  instead of a plain stack count.
- **Mags**: DEF/POW/DEX/MIND, synchro, IQ, color, photon blasts.

See [../TECHNICAL.md](../TECHNICAL.md) for exactly what each field decodes
and how it was verified.

- **Some items share one display name with no other field to distinguish
  them** - real, distinct catalog items, not picker duplicates or data
  errors (e.g. six different shields all named "Barrier"). Where that
  happens, the picker and the inventory/bank row append the item's own hex
  ID (e.g. "AGITO [001003]") so the choice doesn't look arbitrary.
- **Items that don't exist on Dreamcast are labeled "(GC only)"** in the
  picker.
- **A Details column shows a short text summary** of the same
  instance-specific fields the edit dialog exposes as controls (grind and
  bonuses for a weapon, slots/DEF/EVP for armor, etc.) instead of raw
  `data1`/`data2` hex - still read-only, since real edits go through the
  "Edit item…" dialog.

## Dreamcast specifics

- **The Details tab additionally shows**: name, class, section ID, meseta,
  play time, level/experience, stats, guild card number, and the two
  online-mail identity fields.
- **Inventory behaves identically to GC's** - same item picker,
  Details column, and equip behavior, since it's the same underlying item
  format.
