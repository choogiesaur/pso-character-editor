import { BufferView, crc32 } from "./binary.js";
import { decodeMarked } from "./text.js";
import { decryptFixedSizeSection, encryptFixedSizeSection } from "./encryption.js";
import { CHARACTER_FILE_SIZE } from "./gcCharacter.js";

export const GCI_HEADER_SIZE = 0x2088;
const SYSTEM_FILE_SIZE = 0x11c;
// PSOGCEp3SystemFile wraps PSOGCSystemFile as its first field plus extra
// Ep3-only bytes appended after it, so it's larger but starts identically.
const EP3_SYSTEM_FILE_SIZE = 0x12c;
const GUILD_CARD_FILE_SIZE = 0xe28c;
const EP3_CHARACTER_FILE_SIZE = 0x194b0;

export const GciDataType = {
  SYSTEM: "system",
  CHARACTER: "character",
  EP3_CHARACTER: "ep3-character",
  GUILD_CARD: "guild-card",
  UNKNOWN: "unknown",
};

export function detectGciDataType(dataSize) {
  switch (dataSize) {
    case SYSTEM_FILE_SIZE:
    case EP3_SYSTEM_FILE_SIZE:
      return GciDataType.SYSTEM;
    case CHARACTER_FILE_SIZE:
      return GciDataType.CHARACTER;
    case EP3_CHARACTER_FILE_SIZE:
      return GciDataType.EP3_CHARACTER;
    case GUILD_CARD_FILE_SIZE:
      return GciDataType.GUILD_CARD;
    default:
      return GciDataType.UNKNOWN;
  }
}

export class GciFile {
  constructor(bytes) {
    if (bytes.length <= GCI_HEADER_SIZE) {
      throw new Error("file is too small to be a .gci save file");
    }
    this.buf = new BufferView(bytes);
  }

  get gameId() { return String.fromCharCode(...this.buf.bytes_(0x00, 4)); }
  get developerId() { return String.fromCharCode(...this.buf.bytes_(0x04, 2)); }
  get internalFileName() { return decodeMarked(this.buf.bytes_(0x08, 0x20)); }
  get gameName() { return decodeMarked(this.buf.bytes_(0x40, 0x1c)); }
  get fileName() { return decodeMarked(this.buf.bytes_(0x60, 0x20)); }
  get embeddedSeed() { return this.buf.u32(0x5c, true); }

  get dataSize() { return this.buf.u32(0x2080, true); }
  set dataSize(v) { this.buf.setU32(0x2080, v, true); }
  get checksum() { return this.buf.u32(0x2084, true); }
  set checksum(v) { this.buf.setU32(0x2084, v, true); }

  get dataType() { return detectGciDataType(this.dataSize); }

  computeChecksum() {
    // CRC-32 over game_name..checksum (0x40..0x2088), with the checksum
    // field itself (the last 4 bytes of that span) treated as zero.
    const region = this.buf.bytes_(0x40, 0x2088 - 0x40).slice();
    region.set([0, 0, 0, 0], 0x2084 - 0x40);
    return crc32(region);
  }

  get checksumCorrect() {
    return this.checksum === this.computeChecksum();
  }

  recomputeChecksum() {
    this.checksum = this.computeChecksum();
  }

  get dataSection() {
    return this.buf.bytes_(GCI_HEADER_SIZE, this.dataSize);
  }

  setDataSection(bytes) {
    if (bytes.length !== this.dataSize) throw new Error("data section size mismatch");
    this.buf.setBytes(GCI_HEADER_SIZE, bytes);
  }

  get raw() {
    return this.buf.bytes;
  }
}

export class GciSystemFile {
  constructor(bytes) {
    // Accepts both the regular system file and the (larger) Ep3 variant,
    // which shares the same layout for all fields read here.
    if (bytes.length !== SYSTEM_FILE_SIZE && bytes.length !== EP3_SYSTEM_FILE_SIZE) {
      throw new Error(`expected ${SYSTEM_FILE_SIZE} (or ${EP3_SYSTEM_FILE_SIZE} for Ep3) bytes for a GC system file, got ${bytes.length}`);
    }
    this.buf = new BufferView(bytes);
  }

  get creationTimestamp() { return this.buf.u32(0x118, true); }
  set creationTimestamp(v) { this.buf.setU32(0x118, v, true); }
  get language() { return this.buf.u8(0x07); }
  set language(v) { this.buf.setU8(0x07, v); }

  // This value is used as the round-1 encryption seed for the character and
  // Guild Card files that accompany this system file.
  get round1Seed() { return this.creationTimestamp; }
}

export function decryptGciCharacterData(dataSection, round1Seed, options = {}) {
  return decryptFixedSizeSection(dataSection, round1Seed, true, options);
}

export function encryptGciCharacterData(decryptedBytes, round1Seed, options = {}) {
  return encryptFixedSizeSection(decryptedBytes, round1Seed, true, options);
}
