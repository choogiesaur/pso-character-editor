// Whole-character export files (.psochar): one character's decrypted struct,
// exactly as in the save file, so it can be backed up or moved to another slot
// or card. See src/exportFile.js for the container.

import { BufferView } from "./binary.js";
import { ExportGame, ExportKind, packExport, unpackExport } from "./exportFile.js";
import { CHARACTER_SIZE as EP12_CHARACTER_SIZE, GcCharacterView } from "./gcCharacter.js";
import { CHARACTER_SIZE as EP3_CHARACTER_SIZE } from "./ep3Character.js";

const CHARACTER_SIZES = new Map([
  [ExportGame.EP12, EP12_CHARACTER_SIZE],
  [ExportGame.EP3, EP3_CHARACTER_SIZE],
]);
const SIGNATURE = 0xa205b064;
const SIGNATURE_OFFSET = 0x0424; // the same in both games

// `character` is a GcCharacterView or Ep3CharacterView. It isn't modified.
export function exportCharacter(game, character) {
  if (character.isEmpty) throw new Error("this slot is empty");
  const data = character.buf.bytes_(character.o, CHARACTER_SIZES.get(game)).slice();
  if (game === ExportGame.EP12) {
    // The editor allows gaps between items until a save is written.
    const copy = new GcCharacterView(data, 0);
    copy.inventory.compact();
    copy.bank.compact();
  }
  return packExport(ExportKind.CHARACTER, game, data);
}

// The character struct in an exported file, or an error saying what's wrong
// with the file.
export function readCharacterFile(game, fileBytes) {
  const { data } = unpackExport(ExportKind.CHARACTER, game, CHARACTER_SIZES.get(game), fileBytes);
  if (new BufferView(data).u32(SIGNATURE_OFFSET, true) !== SIGNATURE) throw new Error("this file doesn't contain a valid character");
  return data;
}

// Overwrites the slot `character` views with an exported file's contents.
export function importCharacter(game, character, fileBytes) {
  character.buf.setBytes(character.o, readCharacterFile(game, fileBytes));
}
