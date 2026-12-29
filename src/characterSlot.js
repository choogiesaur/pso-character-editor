// Single-character export files (.psochar): one character's decrypted struct,
// copied whole, so it can be backed up or moved to another slot or card.
//
// This editor's own format. It is unrelated to the Blue Burst .psochar files
// newserv and Ephinea use, which only share the extension:
//   0x00  8 bytes  magic "PSOCHAR\0"
//   0x08  u8       format version
//   0x09  u8       game (see SlotGame)
//   0x0A  2 bytes  zero
//   0x0C  u32 BE   CRC-32 of the character struct
//   0x10           the character struct, exactly as in the save file

import { BufferView, crc32 } from "./binary.js";
import { CHARACTER_SIZE as EP12_CHARACTER_SIZE, GcCharacterView } from "./gcCharacter.js";
import { CHARACTER_SIZE as EP3_CHARACTER_SIZE } from "./ep3Character.js";

export const SLOT_FILE_EXTENSION = ".psochar";
const MAGIC = "PSOCHAR\0";
const VERSION = 1;
const HEADER_SIZE = 0x10;
const SIGNATURE = 0xa205b064;
const SIGNATURE_OFFSET = 0x0424; // the same in both games

export const SlotGame = {
  EP12: { id: 1, name: "Episode I & II", characterSize: EP12_CHARACTER_SIZE },
  EP3: { id: 3, name: "Episode III", characterSize: EP3_CHARACTER_SIZE },
};

// `character` is a GcCharacterView or Ep3CharacterView. It isn't modified.
export function exportCharacter(game, character) {
  if (character.isEmpty) throw new Error("this slot is empty");
  const data = character.buf.bytes_(character.o, game.characterSize).slice();
  if (game === SlotGame.EP12) {
    // The editor allows gaps between items until a save is written.
    const copy = new GcCharacterView(data, 0);
    copy.inventory.compact();
    copy.bank.compact();
  }
  const out = new BufferView(new Uint8Array(HEADER_SIZE + data.length));
  out.setBytes(0, new TextEncoder().encode(MAGIC));
  out.setU8(0x08, VERSION);
  out.setU8(0x09, game.id);
  out.setU32(0x0c, crc32(data), true);
  out.setBytes(HEADER_SIZE, data);
  return out.bytes;
}

// The character struct in an exported file, or an error saying what's wrong
// with the file.
export function readCharacterFile(game, fileBytes) {
  const file = new BufferView(fileBytes);
  if (fileBytes.length < HEADER_SIZE || new TextDecoder().decode(file.bytes_(0, MAGIC.length)) !== MAGIC) {
    throw new Error(`this isn't a character file exported by this editor (${SLOT_FILE_EXTENSION})`);
  }
  if (file.u8(0x08) !== VERSION) throw new Error("this character file was made by a newer version of the editor");
  const source = Object.values(SlotGame).find((g) => g.id === file.u8(0x09));
  if (source !== game) throw new Error(`this character is from ${source?.name ?? "an unknown game"}, not ${game.name}`);

  const data = fileBytes.slice(HEADER_SIZE);
  if (data.length !== game.characterSize || crc32(data) !== file.u32(0x0c, true)) {
    throw new Error("this character file is damaged or incomplete");
  }
  if (new BufferView(data).u32(SIGNATURE_OFFSET, true) !== SIGNATURE) throw new Error("this file doesn't contain a valid character");
  return data;
}

// Overwrites the slot `character` views with an exported file's contents.
export function importCharacter(game, character, fileBytes) {
  character.buf.setBytes(character.o, readCharacterFile(game, fileBytes));
}
