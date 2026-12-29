// The container shared by this editor's own export files:
//   .psochar  one whole character      (src/characterSlot.js)
//   .psoinv   a character's inventory  (src/itemTransfer.js)
//   .psobank  a character's bank       (src/itemTransfer.js)
//
// The .psochar files newserv and Ephinea use for Blue Burst are an unrelated
// format that only shares the extension.
//
//   0x00  8 bytes  magic, NUL-padded (see ExportKind)
//   0x08  u8       format version
//   0x09  u8       game (see ExportGame)
//   0x0A  u8       .psoinv: class of the character it came from; otherwise 0
//   0x0B  u8       zero
//   0x0C  u32 BE   CRC-32 of the data
//   0x10           the data

import { BufferView, crc32 } from "./binary.js";

const VERSION = 1;
const HEADER_SIZE = 0x10;
const MAGIC_SIZE = 8;

export const ExportKind = {
  CHARACTER: { magic: "PSOCHAR", extension: ".psochar", name: "character", article: "a" },
  INVENTORY: { magic: "PSOINV", extension: ".psoinv", name: "inventory", article: "an" },
  BANK: { magic: "PSOBANK", extension: ".psobank", name: "bank", article: "a" },
};

export const ExportGame = {
  EP12: { id: 1, name: "Episode I & II" },
  DC: { id: 2, name: "the Dreamcast version" },
  EP3: { id: 3, name: "Episode III" },
};

export function packExport(kind, game, data, charClass = 0) {
  const out = new BufferView(new Uint8Array(HEADER_SIZE + data.length));
  out.setBytes(0, new TextEncoder().encode(kind.magic));
  out.setU8(0x08, VERSION);
  out.setU8(0x09, game.id);
  out.setU8(0x0a, charClass);
  out.setU32(0x0c, crc32(data), true);
  out.setBytes(HEADER_SIZE, data);
  return out.bytes;
}

// Returns { data, charClass }, or throws an error saying what's wrong with the
// file. `size` is how long the data has to be.
export function unpackExport(kind, game, size, fileBytes) {
  const file = new BufferView(fileBytes);
  const magic = fileBytes.length < HEADER_SIZE ? "" : new TextDecoder().decode(file.bytes_(0, MAGIC_SIZE)).replace(/\0+$/, "");
  if (magic !== kind.magic) {
    const actual = Object.values(ExportKind).find((k) => k.magic === magic);
    throw new Error(
      actual ? `this is ${actual.article} ${actual.name} file, not ${kind.article} ${kind.name} file` : `this isn't ${kind.article} ${kind.name} file exported by this editor (${kind.extension})`
    );
  }
  if (file.u8(0x08) !== VERSION) throw new Error(`this ${kind.name} file was made by a newer version of the editor`);
  const source = Object.values(ExportGame).find((g) => g.id === file.u8(0x09));
  if (source !== game) throw new Error(`this ${kind.name} is from ${source?.name ?? "an unknown game"}, not ${game.name}`);
  const data = fileBytes.slice(HEADER_SIZE);
  if (data.length !== size || crc32(data) !== file.u32(0x0c, true)) {
    throw new Error(`this ${kind.name} file is damaged or incomplete`);
  }
  return { data, charClass: file.u8(0x0a) };
}
