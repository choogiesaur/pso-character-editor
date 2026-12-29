// What a GameCube item looks like when it's new, and the stats its type has.
//
// A save only holds what varies between two items of a type: grind, bonuses,
// slots, quantity, mag stats. The rest (a weapon's ATP, an armor's DFP) is
// looked up by the game in its own ItemPMT.prs, so it can be shown but not
// edited. `table` is web/data/item-stats-gc.json, which tools/build-gc-item-
// stats.py makes from that file and which describes the fields.
//
// Starting values follow the game's drop code, with its random rolls (grind,
// percentages, DEF/EVP bonuses, armor slots) left at 0.

import { maxToolStackSize, WeaponDetailsView } from "./itemDetails.js";
import { MagStatsView } from "./magStats.js";

// `table` may be null while it's loading.
export function itemStats(table, item) {
  return table?.[item.primaryIdentifierHex] ?? null;
}

export function isStackableTool(item) {
  return item.category === 0x03 && maxToolStackSize(item.type) > 1;
}

// `slot` is an inventory or bank slot that setItemByPrimaryIdentifier() has
// just been called on, so its item data is otherwise zero.
export function applyItemDefaults(table, slot) {
  const item = slot.data;
  if (item.category === 0x02) {
    const mag = new MagStatsView(item.buf.bytes, item.o);
    mag.defRaw = 500;
    mag.synchro = 40;
    mag.color = 18;
    mag.syncLevelByte();
    // Mags get a photon blast by evolving, so each form has its own.
    mag.setPhotonBlasts(itemStats(table, item)?.blast ?? null, null, null);
  }
  const weapon = new WeaponDetailsView(item.buf.bytes, item.o);
  if (weapon.isSealedJSword) weapon.killCount = 0;
  setQuantity(slot, 1);
}

// Stackable tools keep a count in the item itself. Bank slots also have their
// own, for every kind of item, and that's the one the game goes by.
export function setQuantity(slot, quantity) {
  if (isStackableTool(slot.data)) slot.data.buf.setU8(slot.data.o + 5, quantity);
  slot.amount = quantity;
}
