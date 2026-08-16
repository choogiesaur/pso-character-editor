import { BufferView } from "./binary.js";
import { decodeAscii, encodeAscii, decodeMarked, encodeMarked } from "./text.js";
import { InventoryView, DispDataView } from "./gcCharacter.js";

// PSO Dreamcast character save data - the decrypted data section of a .vms
// file's PSO/MAIN_DATA record (see src/vms.js for the container format and
// src/encryption.js for the encryption/checksum layer this sits inside).
//
// Not documented anywhere: newserv doesn't implement DC .vms character
// parsing at all (it only needs the in-memory network-protocol structs, not
// this file format), and psotool.c (a dedicated DC save tool) only handles
// the encryption/checksum layer, not individual fields. This layout was
// reverse-engineered from newserv's PSOPCCharacterFile::CharacterEntry::
// Character struct (src/SaveFileFormats.hh) - PC and DC share the exact
// same "DCPCV3" display-data format per newserv's own naming, and PC's
// struct places inventory then disp data in the same relative order and
// sizes GC uses - then verified empirically against a real decrypted DC
// character save: the visual name, plausible low-level character stats,
// a sensible play time, and the exact 0xA205B064 "signature" magic
// constant documented for GC (see PSOGCCharacterFile::Character in the
// same newserv header) all landed exactly where this layout predicts.
//
// Structure (offsets relative to the start of the decrypted data section):
//   0000        checksum (u32 LE - CRC-32 over the whole section with this
//               field zeroed; verified/stripped by decryptFixedSizeSection)
//   0004        inventory (30 items, same layout GC uses, just little-endian -
//               item id is always little-endian on every platform already)
//   0350 (848)  disp: stats/visual/technique levels (PlayerDispDataDCPCV3,
//               same layout GC uses under PlayerDispDataDCPCV3BE, just
//               little-endian)
//   0420 (1056) flags, creationTimestamp, signature, playTimeSeconds,
//               optionFlags, saveCount (6 x u32 LE, same fields/order as
//               PSOPCCharacterFile::CharacterEntry::Character)
//   0438 (1080) networkIdentifier: 20 ASCII bytes. In the real fixture this
//               was checked against, shaped like `<12 hex chars>@<domain>` -
//               almost certainly the Dreamcast Broadband Adapter's network
//               identity (the 12 hex characters read like a MAC address)
//               used for PSO DC's online mail feature, not present in the
//               GC/PC structs at all. No corresponding newserv struct to
//               confirm field name/purpose against - inferred from shape.
//   044C (1100) 8 unexplained padding bytes
//   0454 (1108) networkAccountName: 16 ASCII bytes, immediately after the
//               identifier above - read as a short account/display name
//               tied to the online mail feature (distinct from the
//               character's own name, which lives in disp.visual.name).
//   0464 (1124) unmapped: 1 unexplained non-zero 3-byte value, then zero
//               padding, then 1 more unexplained non-zero 5-byte value,
//               then zero padding through to guildCard. No newserv struct
//               to check these two small values against; likely more
//               network/mail configuration (a flag and a timestamp are
//               plausible guesses given their sizes, but unconfirmed).
//               Exposed as one raw hex blob rather than guessing exact
//               sub-boundaries with no way to verify them.
//   0B8C (2956) guildCard (GuildCardDC, 0x7D bytes) - found by searching for
//               a second copy of the character's own name (guild cards
//               store a redundant copy of it, same as GC does), then
//               confirmed by its section_id/char_class/language fields
//               exactly matching the main disp.visual copies in the real
//               fixture this was verified against.
//   0C09 (3081) 2 unexplained padding/alignment bytes
//   0C0B (3083) symbolChats: 12 entries x 0x58 (88) bytes - a header value
//               (unclear exact meaning), a MARKED-encoded name, and a
//               binary icon/drawing spec, matching newserv's
//               SaveFileSymbolChatEntryGC's total size exactly. Found by
//               searching for a second run of MARKED English text after the
//               guild card; confirmed by the fixed 88-byte stride between
//               names (6 of the 12 slots are named "Hello"/"Good-bye"/
//               "Hurrah!"/"Crying"/"I'm angry!"/"Help me!" - the classic
//               PSO V1/V2 default chat-shortcut phrases) and by the
//               remaining slots' spec bytes being byte-for-byte identical
//               across all of them (the game's own untouched default,
//               not per-slot noise). The exact byte split between the
//               header/name/spec sub-fields has a little residual
//               uncertainty (name decodes real text cleanly at its current
//               offset, but the trailing spec length is 1 byte short of
//               newserv's SymbolChatT struct size, so that internal split
//               is very likely off by one somewhere) - the entry
//               boundaries and count (12 x 88 bytes) themselves are solid.
//               The icon/drawing spec itself isn't decoded field-by-field;
//               exposed as raw hex.
//   0C1B (4139) unmapped (fully zero in the fixture this was checked
//               against - possibly tech-menu shortcuts, a serial number/
//               access key, or other fields PC's own struct has around
//               here, simply unpopulated because this character appears to
//               have never gone online - see guildCard.guildCardNumber)
//               through the end of the data section (whose last 4 bytes are
//               the round2 encryption seed, already consumed by
//               decryptFixedSizeSection, not really "character data")
const CHECKSUM_SIZE = 4;
const INVENTORY_SIZE = 0x34c;
const DISP_SIZE = 0xd0;
const GUILD_CARD_SIZE = 0x7d;
const SYMBOL_CHAT_ENTRY_SIZE = 0x58;
const NUM_SYMBOL_CHATS = 12;
const SYMBOL_CHAT_OFF = { header: 0, name: 5, spec: 0x1d };

const OFF = {
  checksum: 0,
  inventory: CHECKSUM_SIZE,
  disp: CHECKSUM_SIZE + INVENTORY_SIZE,
};
OFF.flags = OFF.disp + DISP_SIZE;
OFF.creation_timestamp = OFF.flags + 4;
OFF.signature = OFF.creation_timestamp + 4;
OFF.play_time_seconds = OFF.signature + 4;
OFF.option_flags = OFF.play_time_seconds + 4;
OFF.save_count = OFF.option_flags + 4;
OFF.network_identifier = OFF.save_count + 4; // 1080
OFF.network_gap = OFF.network_identifier + 20; // 1100
OFF.network_account_name = OFF.network_gap + 8; // 1108
OFF.unmapped = OFF.network_account_name + 16; // 1124
OFF.guild_card = 2956; // located empirically - see file comment above
OFF.unmapped_gap = OFF.guild_card + GUILD_CARD_SIZE; // 3081
OFF.symbol_chats = OFF.unmapped_gap + 2; // 3083
OFF.unmapped2 = OFF.symbol_chats + NUM_SYMBOL_CHATS * SYMBOL_CHAT_ENTRY_SIZE; // 4139

// GuildCardDC (0x7D bytes) - see newserv's src/PlayerSubordinates.hh.
const GC_OFF = { player_tag: 0, guild_card_number: 4, name: 8, description: 0x20, present: 0x79, language: 0x7a, section_id: 0x7b, char_class: 0x7c };

export class DcGuildCardView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }
  get playerTag() { return this.buf.u32(this.o + GC_OFF.player_tag, false); }
  set playerTag(v) { this.buf.setU32(this.o + GC_OFF.player_tag, v, false); }
  get guildCardNumber() { return this.buf.u32(this.o + GC_OFF.guild_card_number, false); }
  set guildCardNumber(v) { this.buf.setU32(this.o + GC_OFF.guild_card_number, v, false); }
  get name() { return decodeAscii(this.buf.bytes_(this.o + GC_OFF.name, 0x18)); }
  set name(str) { this.buf.setBytes(this.o + GC_OFF.name, encodeAscii(str, 0x18)); }
  get description() { return decodeMarked(this.buf.bytes_(this.o + GC_OFF.description, 0x48)); }
  set description(str) { this.buf.setBytes(this.o + GC_OFF.description, encodeMarked(str, 0x48, "latin1")); }
  get present() { return this.buf.u8(this.o + GC_OFF.present) !== 0; }
  set present(v) { this.buf.setU8(this.o + GC_OFF.present, v ? 1 : 0); }
  get language() { return this.buf.u8(this.o + GC_OFF.language); }
  set language(v) { this.buf.setU8(this.o + GC_OFF.language, v); }
  get sectionId() { return this.buf.u8(this.o + GC_OFF.section_id); }
  set sectionId(v) { this.buf.setU8(this.o + GC_OFF.section_id, v); }
  get charClass() { return this.buf.u8(this.o + GC_OFF.char_class); }
  set charClass(v) { this.buf.setU8(this.o + GC_OFF.char_class, v); }

  toJSON() {
    return {
      playerTag: this.playerTag.toString(16),
      guildCardNumber: this.guildCardNumber,
      name: this.name,
      description: this.description,
      present: this.present,
      language: this.language,
      sectionId: this.sectionId,
      charClass: this.charClass,
    };
  }
}

export class SymbolChatEntryView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }
  // Unclear exact meaning (possibly a type/slot-unlocked flag rather than a
  // plain "has this been customized" boolean - one of the fixture's blank,
  // unnamed slots reads nonzero here) - exposed raw rather than asserting
  // semantics this couldn't be confirmed against real data.
  get headerValue() { return this.buf.u32(this.o + SYMBOL_CHAT_OFF.header, false); }
  set headerValue(v) { this.buf.setU32(this.o + SYMBOL_CHAT_OFF.header, v, false); }
  get name() { return decodeMarked(this.buf.bytes_(this.o + SYMBOL_CHAT_OFF.name, 24)); }
  set name(str) { this.buf.setBytes(this.o + SYMBOL_CHAT_OFF.name, encodeMarked(str, 24, "latin1")); }
  // The icon/drawing spec (color/shape bit flags, corner objects, face
  // parts, per newserv's SymbolChatT) isn't decoded field-by-field - exposed
  // as raw hex. Its exact start offset here has a little residual
  // uncertainty (this editor's SYMBOL_CHAT_ENTRY_SIZE/name-length split
  // fits the observed 88-byte stride and the name field decodes real text
  // cleanly, but the trailing byte count doesn't quite match SymbolChatT's
  // own declared 0x3C size by 1 byte, most likely because the true header/
  // name-length split is off by one somewhere within this 88-byte entry,
  // not because the entry boundaries themselves are wrong).
  get specHex() { return this.buf.hex(this.o + SYMBOL_CHAT_OFF.spec, SYMBOL_CHAT_ENTRY_SIZE - SYMBOL_CHAT_OFF.spec); }
  set specHex(hex) { this.buf.setHex(this.o + SYMBOL_CHAT_OFF.spec, SYMBOL_CHAT_ENTRY_SIZE - SYMBOL_CHAT_OFF.spec, hex); }

  toJSON() {
    return { headerValue: this.headerValue, name: this.name, specHex: this.specHex };
  }
}

export class DcCharacterView {
  constructor(bytes) {
    this.buf = new BufferView(bytes);
    this.inventory = new InventoryView(bytes, OFF.inventory, false);
    this.disp = new DispDataView(bytes, OFF.disp, false);
    this.guildCard = new DcGuildCardView(bytes, OFF.guild_card);
    this.symbolChats = Array.from(
      { length: NUM_SYMBOL_CHATS },
      (_, i) => new SymbolChatEntryView(bytes, OFF.symbol_chats + i * SYMBOL_CHAT_ENTRY_SIZE)
    );
  }

  get name() { return this.disp.visual.name; }
  set name(v) { this.disp.visual.name = v; }
  get level() { return this.disp.level; }
  set level(v) { this.disp.level = v; }
  get meseta() { return this.disp.meseta; }
  set meseta(v) { this.disp.meseta = v; }

  get flags() { return this.buf.u32(OFF.flags, false); }
  set flags(v) { this.buf.setU32(OFF.flags, v, false); }
  get creationTimestamp() { return this.buf.u32(OFF.creation_timestamp, false); }
  set creationTimestamp(v) { this.buf.setU32(OFF.creation_timestamp, v, false); }
  get signature() { return this.buf.u32(OFF.signature, false); }
  get playTimeSeconds() { return this.buf.u32(OFF.play_time_seconds, false); }
  set playTimeSeconds(v) { this.buf.setU32(OFF.play_time_seconds, v, false); }
  get optionFlags() { return this.buf.u32(OFF.option_flags, false); }
  set optionFlags(v) { this.buf.setU32(OFF.option_flags, v, false); }
  get saveCount() { return this.buf.u32(OFF.save_count, false); }

  // Shaped like `<12 hex chars>@<domain>` in the real fixture this was
  // checked against - almost certainly the Broadband Adapter's network
  // identity for PSO DC's online mail feature (see the file-level comment).
  get networkIdentifier() { return decodeAscii(this.buf.bytes_(OFF.network_identifier, 20)); }
  set networkIdentifier(v) { this.buf.setBytes(OFF.network_identifier, encodeAscii(v, 20)); }
  get networkAccountName() { return decodeAscii(this.buf.bytes_(OFF.network_account_name, 16)); }
  set networkAccountName(v) { this.buf.setBytes(OFF.network_account_name, encodeAscii(v, 16)); }

  // The still-unmapped regions - not yet mapped to named fields (see the
  // file-level comment above).
  get unmappedGapAfterNetworkIdentifierHex() {
    return this.buf.hex(OFF.network_gap, OFF.network_account_name - OFF.network_gap);
  }
  get unmappedBeforeGuildCardHex() {
    return this.buf.hex(OFF.unmapped, OFF.guild_card - OFF.unmapped);
  }
  get unmappedGapAfterGuildCardHex() {
    return this.buf.hex(OFF.unmapped_gap, OFF.symbol_chats - OFF.unmapped_gap);
  }
  get unmappedAfterSymbolChatsHex() {
    return this.buf.hex(OFF.unmapped2, this.buf.bytes.length - OFF.unmapped2);
  }

  toJSON() {
    return {
      flags: this.flags,
      creationTimestamp: this.creationTimestamp,
      signature: this.signature.toString(16),
      playTimeSeconds: this.playTimeSeconds,
      optionFlags: this.optionFlags.toString(16),
      saveCount: this.saveCount,
      inventory: this.inventory.toJSON(),
      disp: this.disp.toJSON(),
      networkIdentifier: this.networkIdentifier,
      unmappedGapAfterNetworkIdentifierHex: this.unmappedGapAfterNetworkIdentifierHex,
      networkAccountName: this.networkAccountName,
      unmappedBeforeGuildCardHex: this.unmappedBeforeGuildCardHex,
      guildCard: this.guildCard.toJSON(),
      unmappedGapAfterGuildCardHex: this.unmappedGapAfterGuildCardHex,
      symbolChats: this.symbolChats.map((s) => s.toJSON()),
      unmappedAfterSymbolChatsHex: this.unmappedAfterSymbolChatsHex,
    };
  }
}
