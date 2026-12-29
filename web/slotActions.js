// The import/export rows: whole characters (both editor pages), and inventory
// or bank (Episodes I & II and Dreamcast).

import { ExportKind } from "../src/exportFile.js";
import { exportCharacter, importCharacter, readCharacterFile } from "../src/characterSlot.js";
import { exportBank, exportInventory, importBank, importInventory, readBankFile, readInventoryFile } from "../src/itemTransfer.js";
import { displayName, fileSafeName, transferRow } from "./transferRow.js";

const items = (n) => `${n} item${n === 1 ? "" : "s"}`;

// `onImported()` re-renders the page after the slot has been replaced.
export function renderSlotActions(container, { game, character, slot, onImported }) {
  container.replaceChildren(transferRow({
    exportLabel: "Export character",
    importLabel: `Import into slot ${slot + 1}`,
    hint: "Exported files are complete copies, including the guild card number and any saved network login, so be careful who you share them with.",
    filename: `${fileSafeName(character)}-slot${slot + 1}${ExportKind.CHARACTER.extension}`,
    canExport: !character.isEmpty,
    exportFile: () => exportCharacter(game, character),
    confirmText: (bytes, name) => {
      readCharacterFile(game, bytes);
      return character.isEmpty ? null : `Replace ${displayName(character)} in slot ${slot + 1} with the character in "${name}"?`;
    },
    importFile: (bytes) => importCharacter(game, character, bytes),
    onImported,
  }));
}

export function inventoryActions({ game, character, onImported }) {
  return transferRow({
    exportLabel: "Export inventory",
    importLabel: "Import inventory",
    hint: "Items only: carried meseta, materials and techniques stay with the character. Items from a different class arrive unequipped.",
    filename: `${fileSafeName(character)}${ExportKind.INVENTORY.extension}`,
    canExport: !character.isEmpty,
    canImport: !character.isEmpty,
    exportFile: () => exportInventory(game, character),
    confirmText: (bytes, name) => {
      const { count } = readInventoryFile(game, character, bytes);
      const current = character.inventory.items.filter((s) => s.present).length;
      return `Replace ${displayName(character)}'s inventory (${items(current)}) with the ${items(count)} in "${name}"?`;
    },
    importFile: (bytes) => importInventory(game, character, bytes),
    onImported,
  });
}

export function bankActions({ game, character, onImported }) {
  return transferRow({
    exportLabel: "Export bank",
    importLabel: "Import bank",
    hint: "Includes the bank's meseta.",
    filename: `${fileSafeName(character)}${ExportKind.BANK.extension}`,
    canExport: !character.isEmpty,
    canImport: !character.isEmpty,
    exportFile: () => exportBank(game, character),
    confirmText: (bytes, name) => {
      const { count, meseta } = readBankFile(game, character, bytes);
      const current = character.bank.items.filter((s) => s.present).length;
      return (
        `Replace ${displayName(character)}'s bank (${items(current)}, ${character.bank.meseta} meseta) ` +
        `with the one in "${name}" (${items(count)}, ${meseta} meseta)?`
      );
    },
    importFile: (bytes) => importBank(game, character, bytes),
    onImported,
  });
}
