// Inventory (.psoinv) and bank (.psobank) export files. See src/exportFile.js
// for the container. These work on GcCharacterView and DcCharacterView alike,
// but files only go back into the same game: the two store numbers in
// opposite byte orders.
//
// .psoinv data is the 30 inventory slots, packed to the front, with their
// extension bytes zeroed. Those bytes hold material counts and technique
// levels, which belong to the character and not the items (see gcCharacter.js),
// so imports leave the character's own in place. Carried meseta isn't part of
// the inventory either.
//
// .psobank data is the whole bank struct, bank meseta included.

import { ExportKind, packExport, unpackExport } from "./exportFile.js";
import { UnitDetailsView } from "./itemDetails.js";

const EXTENSION_BYTES = [2, 3]; // within an inventory slot
const BANK_HEADER_SIZE = 8;

// Checks that items are packed from the first slot on, and counts them.
function countPacked(present, kind) {
  const count = present.filter(Boolean).length;
  if (present.lastIndexOf(true) !== count - 1) throw new Error(`this file doesn't contain a valid ${kind.name}`);
  return count;
}

export function exportInventory(game, character) {
  const slots = character.inventory.items;
  const slotSize = slots[0].itemBytes.length;
  const data = new Uint8Array(slots.length * slotSize);
  slots.filter((s) => s.present).forEach((slot, i) => {
    const bytes = slot.itemBytes;
    for (const b of EXTENSION_BYTES) bytes[b] = 0;
    data.set(bytes, i * slotSize);
  });
  return packExport(ExportKind.INVENTORY, game, data, character.disp.visual.charClass);
}

// Returns { items, count, charClass }, or throws an error saying what's wrong
// with the file. `character` is where it would go; it isn't modified.
export function readInventoryFile(game, character, fileBytes) {
  const slots = character.inventory.items;
  const slotSize = slots[0].itemBytes.length;
  const { data, charClass } = unpackExport(ExportKind.INVENTORY, game, slots.length * slotSize, fileBytes);
  const items = slots.map((_, i) => data.subarray(i * slotSize, (i + 1) * slotSize));
  return { items, count: countPacked(items.map((b) => b[0] !== 0), ExportKind.INVENTORY), charClass };
}

// Replaces the character's items. If they came from another class they arrive
// unequipped, since that class may not be able to use them.
export function importInventory(game, character, fileBytes) {
  const { items, count, charClass } = readInventoryFile(game, character, fileBytes);
  const keepEquipped = charClass === character.disp.visual.charClass;
  character.inventory.items.forEach((slot, i) => {
    slot.itemBytes = items[i];
    if (!keepEquipped && slot.equipped) {
      slot.equipped = false;
      // Units also record which of the four unit slots they're in.
      if (slot.data.category === 0x01 && slot.data.type === 0x03) {
        new UnitDetailsView(slot.data.buf.bytes, slot.data.o).equippedSlotIndex = 0;
      }
    }
  });
  character.inventory.numItems = count;
}

const bankSize = (bank) => {
  const slots = bank.items;
  return BANK_HEADER_SIZE + slots.length * (slots[1].o - slots[0].o);
};

export function exportBank(game, character) {
  const { bank } = character;
  const data = bank.buf.bytes_(bank.o, bankSize(bank)).slice();
  new bank.constructor(data, 0).compact();
  return packExport(ExportKind.BANK, game, data);
}

// Returns { data, count, meseta }, or throws like readInventoryFile.
export function readBankFile(game, character, fileBytes) {
  const { bank } = character;
  const { data } = unpackExport(ExportKind.BANK, game, bankSize(bank), fileBytes);
  const view = new bank.constructor(data, 0);
  const count = countPacked(view.items.map((s) => s.present), ExportKind.BANK);
  if (view.numItems !== count) throw new Error("this file doesn't contain a valid bank");
  return { data, count, meseta: view.meseta };
}

export function importBank(game, character, fileBytes) {
  character.bank.buf.setBytes(character.bank.o, readBankFile(game, character, fileBytes).data);
}
