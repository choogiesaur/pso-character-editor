// GameCube PSO guild card file (PSO_GUILDCARD) - the address book of other
// players' guild cards, saved next to the character and system files.
//
// Much simpler than its Dreamcast counterpart (src/dcGuildCardFile.js): the
// whole data section is encrypted, the checksum covers all of it, and there is
// nothing to recover - the round-1 seed is the system file's creation
// timestamp, exactly as for the character file, so decryption needs the
// PSO_SYSTEM file that shares the card. Byte order is big-endian throughout.
//
// Layout follows newserv's PSOGCGuildCardFile (src/SaveFileFormats.hh) and is
// confirmed against a real card: 210 card slots, then up to 28 blocked
// senders, then the creation timestamp and round-2 seed.

import { BufferView } from "./binary.js";
import { decodeAscii, encodeAscii, decodeMarked, encodeMarked } from "./text.js";
import { decryptGciCharacterData, encryptGciCharacterData } from "./gci.js";
import { CHAR_CLASS_NAMES, SECTION_ID_NAMES } from "./gcCharacter.js";

export const FILE_SIZE = 0xe28c;
export const NUM_ENTRIES = 0xd2;
export const NUM_BLOCKED_SENDERS = 0x1c;
export const ENTRY_SIZE = 0x100;
export const CARD_SIZE = 0x90;

const OFF = {
  checksum: 0,
  unknown_a1: 4,
  entries: 0xc4,
  blocked_senders: 0xd2c4,
  creation_timestamp: 0xe284,
  round2_seed: 0xe288,
};

// GuildCardGCBE - the same struct the game sends over the network.
const CARD_OFF = { player_tag: 0, guild_card_number: 4, name: 8, description: 0x20, present: 0x8c, language: 0x8d, section_id: 0x8e, char_class: 0x8f };
const DESCRIPTION_SIZE = 0x6c;
// Each slot holds a card plus a comment the local player wrote about them,
// which the card struct itself has no room for.
const ENTRY_COMMENT_OFF = 0x94;
const ENTRY_COMMENT_SIZE = 0x6c;

if (OFF.entries + NUM_ENTRIES * ENTRY_SIZE !== OFF.blocked_senders) {
  throw new Error("guild card entry array no longer lines up with the blocked sender list");
}
if (OFF.blocked_senders + NUM_BLOCKED_SENDERS * CARD_SIZE !== OFF.creation_timestamp) {
  throw new Error("blocked sender list no longer lines up with the fields after it");
}

const LANGUAGE_NAMES = ["Japanese", "English", "German", "French", "Spanish"];

// GC save timestamps count from 2000-01-01, not the Unix epoch - the console
// clock's own epoch. newserv writes them the same way (SaveFileFormats.cc
// subtracts 946684800 from the current time), and reading them as Unix time
// puts these files in the 1970s.
const GC_EPOCH_UNIX_SECONDS = 946684800;

// Decrypts a guild card file's data section. `round1Seed` is the paired system
// file's creation timestamp (GciSystemFile.round1Seed).
//
// Returns the plaintext, or null if the seed doesn't fit - which for this
// format means the wrong system file, since there is nothing else it could be.
export function decryptGcGuildCardFile(dataSection, round1Seed) {
  if (dataSection.length !== FILE_SIZE) return null;
  try {
    return decryptGciCharacterData(dataSection, round1Seed, { skipChecksum: false });
  } catch {
    return null;
  }
}

export function encryptGcGuildCardFile(plaintext, round1Seed, options = {}) {
  return encryptGciCharacterData(plaintext, round1Seed, options);
}

export class GcGuildCardView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }
  get playerTag() { return this.buf.u32(this.o + CARD_OFF.player_tag, true); }
  set playerTag(v) { this.buf.setU32(this.o + CARD_OFF.player_tag, v, true); }
  get guildCardNumber() { return this.buf.u32(this.o + CARD_OFF.guild_card_number, true); }
  set guildCardNumber(v) { this.buf.setU32(this.o + CARD_OFF.guild_card_number, v, true); }
  get name() { return decodeAscii(this.buf.bytes_(this.o + CARD_OFF.name, 0x18)); }
  set name(str) { this.buf.setBytes(this.o + CARD_OFF.name, encodeAscii(str, 0x18)); }
  get description() { return decodeMarked(this.buf.bytes_(this.o + CARD_OFF.description, DESCRIPTION_SIZE)); }
  set description(str) { this.buf.setBytes(this.o + CARD_OFF.description, encodeMarked(str, DESCRIPTION_SIZE, "latin1")); }
  get present() { return this.buf.u8(this.o + CARD_OFF.present) !== 0; }
  set present(v) { this.buf.setU8(this.o + CARD_OFF.present, v ? 1 : 0); }
  get language() { return this.buf.u8(this.o + CARD_OFF.language); }
  set language(v) { this.buf.setU8(this.o + CARD_OFF.language, v); }
  get languageName() { return LANGUAGE_NAMES[this.language] ?? `unknown(${this.language})`; }
  get sectionId() { return this.buf.u8(this.o + CARD_OFF.section_id); }
  set sectionId(v) { this.buf.setU8(this.o + CARD_OFF.section_id, v); }
  get sectionIdName() { return SECTION_ID_NAMES[this.sectionId] ?? `unknown(${this.sectionId})`; }
  get charClass() { return this.buf.u8(this.o + CARD_OFF.char_class); }
  set charClass(v) { this.buf.setU8(this.o + CARD_OFF.char_class, v); }
  get charClassName() { return CHAR_CLASS_NAMES[this.charClass] ?? `unknown(${this.charClass})`; }

  toJSON() {
    return {
      playerTag: this.playerTag.toString(16),
      guildCardNumber: this.guildCardNumber,
      name: this.name,
      description: this.description,
      present: this.present,
      language: this.language,
      languageName: this.languageName,
      sectionId: this.sectionId,
      sectionIdName: this.sectionIdName,
      charClass: this.charClass,
      charClassName: this.charClassName,
    };
  }
}

export class GcGuildCardFileView {
  constructor(bytes) {
    this.buf = new BufferView(bytes);
    this.bytes = bytes;
  }

  get checksum() { return this.buf.u32(OFF.checksum, true); }
  get creationTimestamp() { return this.buf.u32(OFF.creation_timestamp, true); }
  get round2Seed() { return this.buf.u32(OFF.round2_seed, true); }

  get creationTime() {
    const t = this.creationTimestamp;
    return t ? new Date((t + GC_EPOCH_UNIX_SECONDS) * 1000).toISOString() : null;
  }

  entry(index) {
    return new GcGuildCardView(this.bytes, OFF.entries + index * ENTRY_SIZE);
  }

  // The local player's own note about this card's owner, stored alongside the
  // card rather than inside it.
  comment(index) {
    return decodeMarked(this.buf.bytes_(OFF.entries + index * ENTRY_SIZE + ENTRY_COMMENT_OFF, ENTRY_COMMENT_SIZE));
  }

  blockedSender(index) {
    return new GcGuildCardView(this.bytes, OFF.blocked_senders + index * CARD_SIZE);
  }

  get entries() {
    return Array.from({ length: NUM_ENTRIES }, (_, i) => this.entry(i));
  }

  get presentEntries() {
    return this.entries.filter((e) => e.present);
  }

  get blockedSenders() {
    return Array.from({ length: NUM_BLOCKED_SENDERS }, (_, i) => this.blockedSender(i)).filter((e) => e.present || e.guildCardNumber !== 0);
  }

  toJSON({ includeEmpty = false } = {}) {
    const entries = [];
    this.entries.forEach((card, index) => {
      if (!card.present && !includeEmpty) return;
      entries.push({ index, ...card.toJSON(), comment: this.comment(index) });
    });
    return {
      checksum: this.checksum.toString(16),
      creationTimestamp: this.creationTimestamp,
      creationTime: this.creationTime,
      numPresent: this.presentEntries.length,
      entries,
      blockedSenders: this.blockedSenders.map((c) => c.toJSON()),
    };
  }
}
