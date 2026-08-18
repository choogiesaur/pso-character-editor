import { BufferView } from "./binary.js";
import { decodeAscii, encodeAscii, decodeMarked, encodeMarked } from "./text.js";
import { InventoryView, DispDataView } from "./gcCharacter.js";
import { ItemDataView } from "./itemData.js";

// PSO Dreamcast character save data - the decrypted data section of a .vms
// file's PSO/MAIN_DATA record (see src/vms.js for the container format and
// src/encryption.js for the encryption/checksum layer this sits inside).
//
// Originally reverse-engineered blind: at the time this was first written,
// newserv didn't implement DC .vms character parsing at all (it only needed
// the in-memory network-protocol structs, not this file format), and
// psotool.c (a dedicated DC save tool) only handled the encryption/checksum
// layer, not individual fields. The layout was built from newserv's
// PSOPCCharacterFile::CharacterEntry::Character struct (src/
// SaveFileFormats.hh) - PC and DC share the exact same "DCPCV3" display-data
// format per newserv's own naming, and PC's struct places inventory then
// disp data in the same relative order and sizes GC uses - then verified
// empirically against a real decrypted DC character save: the visual name,
// plausible low-level character stats, a sensible play time, and the exact
// 0xA205B064 "signature" magic constant documented for GC (see
// PSOGCCharacterFile::Character in the same newserv header) all landed
// exactly where this layout predicted.
//
// newserv has since added real DC structs of its own (PSODCV1CharacterFile/
// PSODCV2CharacterFile in the same header) - this project's real captured
// saves match PSODCV1CharacterFile::Character exactly (same total size,
// same field order throughout). That struct is now the source of truth
// for everything below; see each field's own note for what it corrected.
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
//   0438 (1080) pppUsername: 28 ASCII bytes (previously documented as a
//               20-byte "networkIdentifier" with 8 "unexplained padding
//               bytes" after it - those were actually just the tail of this
//               same field, which is 28 bytes long). Confirmed against
//               newserv's PSODCV1CharacterFile::Character::ppp_username
//               (src/SaveFileFormats.hh) - the Dreamcast's PPP dial-up
//               username, shaped like `<12 hex chars>@<domain>` in every
//               real example seen (the 12 hex characters read like a MAC
//               address).
//   0454 (1108) pppPassword: 16 ASCII bytes, immediately after the username
//               above - confirmed against newserv's ppp_password at the
//               same relative position. Previously documented as
//               "networkAccountName"; it's the PPP dial-up password, not an
//               account display name (the character's own name lives in
//               disp.visual.name).
//   0464 (1124) questFlagsHex: 384 bytes. Confirmed against newserv's
//               QuestFlagsV1 (src/PlayerSubordinates.hh) - a bitfield of
//               3 x 1024 one-bit quest-completion flags (128 bytes each,
//               one per PSO V1 difficulty: Normal/Hard/Very Hard), packed
//               back-to-back for exactly 384 bytes. Previously guessed as
//               "possibly per-difficulty progress data, packed float32s" -
//               the "3 slots spaced 128 bytes apart" observation was right,
//               just the content guess was wrong: sparse quest-completion
//               bits, not floats. Not decoded into individual quest
//               flags here - exposed as raw hex. How populated this is
//               scales with the character: this project's own low-level,
//               low-playtime committed fixture only has the first slot
//               partially filled (the other two fully zero), while a real
//               level 58+, many-hours-played character has all 3 slots
//               populated.
//   05E4 (1508) bank: num_items (u32 LE), meseta (u32 LE), then up to 60 x
//               24-byte slots (ItemData, 20 bytes, + amount u16 LE +
//               present u16 LE - the same PlayerBankItemT shape GC's own
//               bank uses, just little-endian and a smaller 60-item
//               capacity instead of GC's 200). Found by noticing this whole
//               region reads as fully zero for low-level characters but
//               densely packed with data for a heavily-played one; the
//               num_items field's value exactly matched the count of
//               present-flagged 24-byte slots found by searching for the
//               repeating amount/present tail pattern, and every single
//               item in a real 49-item bank decoded to a real, correctly-
//               categorized PSO item name (weapons, armor, units, a mag,
//               and stacked/single tools) via the existing GC-shared item
//               name tables - about as strong a confirmation as this
//               project's reverse-engineering gets without a reference
//               struct to check against. 60 items is the exact capacity
//               implied by this region's fixed size (1440 bytes / 24 =
//               60.0 with zero remainder), not a guess.
//   0B8C (2956) guildCard (GuildCardDC, 0x7D bytes) - found by searching for
//               a second copy of the character's own name (guild cards
//               store a redundant copy of it, same as GC does), then
//               confirmed by its section_id/char_class/language fields
//               exactly matching the main disp.visual copies in the real
//               fixture this was verified against.
//   0C09 (3081) 3 unexplained padding/alignment bytes (newserv's unknown_s1,
//               "probably actually unused"). CORRECTION: previously counted
//               as only 2 bytes, which shifted symbolChats (and everything
//               computed from it below) 1 byte early - confirmed and fixed
//               against newserv's PSODCV1CharacterFile::Character struct.
//   0C0C (3084) symbolChats: 12 entries x 0x58 (88) bytes - present (u32),
//               a MARKED-encoded 24-byte name, then a 60-byte icon/drawing
//               spec, matching newserv's SaveFileSymbolChatEntryDCXB
//               exactly (src/SaveFileFormats.hh). Found by searching for a
//               second run of MARKED English text after the guild card;
//               confirmed by the fixed 88-byte stride between names (6 of
//               the 12 slots are named "Hello"/"Good-bye"/"Hurrah!"/
//               "Crying"/"I'm angry!"/"Help me!" - the classic PSO V1/V2
//               default chat-shortcut phrases) and by the remaining slots'
//               spec bytes being byte-for-byte identical across all of them
//               (the game's own untouched default, not per-slot noise).
//               CORRECTION: the internal present/name/spec split used to be
//               1 byte off (a symptom of the 3-vs-2-byte gap above) - name
//               and spec happened to still decode correctly regardless
//               (this file's own offsets compensated for the outer error),
//               but present read a meaningless byte-shifted value, which is
//               why it used to be documented as "a header value, unclear
//               exact meaning" rather than newserv's own name for it. The
//               icon/drawing spec itself still isn't decoded field-by-field;
//               exposed as raw hex.
//   102C (4140) shortcutsHex: 20 entries x 0x40 (64) bytes, matching
//               newserv's SaveFileShortcutEntryDC exactly. Each entry is a
//               type tag (1=text, 2=word-select,
//               3=symbol-chat) followed by a union of those three shapes -
//               PSO V1's customizable chat shortcuts, beyond the 12 fixed
//               symbolChats slots above. Previously documented as
//               "unmapped... an extended set of word-select/auto-chat
//               phrases" from its byte shape alone, before newserv's struct
//               confirmed exactly what it is. Still exposed as raw hex, not
//               decoded per-entry - the type/union split isn't implemented
//               here yet, and (like symbolChats) this region can contain
//               genuinely personal text a player typed in (real save files
//               have shown a real-looking email address in here), so this
//               project doesn't reproduce its contents anywhere else either.
//   len-24      serialNumber: 16 ASCII bytes (only the first 8 are ever
//               populated in real data seen so far, zero-padded after) -
//               matches newserv's PC struct exactly (offset 0x1D30 of
//               0x1D54, i.e. 0x24 bytes before the end): an 8-hex-digit
//               value. Zero/empty in every character that's never gone
//               online (guildCard.guildCardNumber == 0), populated in one
//               that has. IMPORTANT CORRECTION: this is *not* simply "this
//               character's own encryption seed/serial number" - confirmed
//               by direct test, since the exact value stored in one real
//               character's serialNumber field turned out to be the actual,
//               correct round-1 seed for a *completely different* character
//               file (from a different memory card, created ~4 years
//               later). So this field can reference a different save's
//               serial number entirely - what determines which one, or why,
//               isn't understood; PSO DC's online mail/guild-card-exchange
//               features are the most plausible place such a cross-
//               reference would come from, but that's a guess. Only reads
//               as ASCII/is a real 32-bit-seed-shaped value reliably - don't
//               assume it identifies *this* character's own account.
//   len-20      accessKey: 16 ASCII bytes (again only 8 populated in
//               practice), same position newserv's PC struct has access_key
//               (0x1D40) - unlike PC's comment claiming that field is
//               decimal digits, real examples seen here are alphanumeric,
//               so "as decimal" may be PC-specific or simply wrong. Same
//               cross-reference caveat as serialNumber above likely applies
//               here too, though not independently confirmed.
//   len-4       round2 encryption seed (u32 LE, already consumed by
//               decryptFixedSizeSection - not really "character data")
const CHECKSUM_SIZE = 4;
const INVENTORY_SIZE = 0x34c;
const DISP_SIZE = 0xd0;
const GUILD_CARD_SIZE = 0x7d;
const SYMBOL_CHAT_ENTRY_SIZE = 0x58;
const NUM_SYMBOL_CHATS = 12;
const SYMBOL_CHAT_OFF = { present: 0, name: 4, spec: 0x1c };
const PPP_USERNAME_SIZE = 28;
const PPP_PASSWORD_SIZE = 16;
const QUEST_FLAGS_SIZE = 384;
const GUILD_CARD_TAIL_GAP_SIZE = 3; // newserv's unknown_s1
const SHORTCUT_ENTRY_SIZE = 0x40;
const NUM_SHORTCUTS = 20;
const BANK_ITEM_SIZE = 0x18; // ItemData (0x14) + amount (u16 LE) + present (u16 LE)
const NUM_BANK_ITEMS = 60;
const BANK_OFF = { num_items: 0, meseta: 4, items: 8 };
const BANK_ITEM_OFF = { data: 0, amount: 0x14, present: 0x16 };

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
OFF.ppp_username = OFF.save_count + 4; // 1080
OFF.ppp_password = OFF.ppp_username + PPP_USERNAME_SIZE; // 1108
OFF.quest_flags = OFF.ppp_password + PPP_PASSWORD_SIZE; // 1124
OFF.bank = OFF.quest_flags + QUEST_FLAGS_SIZE; // 1508
OFF.guild_card = 2956; // located empirically - see file comment above
OFF.guild_card_tail_gap = OFF.guild_card + GUILD_CARD_SIZE; // 3081
OFF.symbol_chats = OFF.guild_card_tail_gap + GUILD_CARD_TAIL_GAP_SIZE; // 3084
OFF.shortcuts = OFF.symbol_chats + NUM_SYMBOL_CHATS * SYMBOL_CHAT_ENTRY_SIZE; // 4140

// The bank's 60 item slots run right up to guildCard with no gap - a good
// structural sanity check that the layout above (particularly the 384-byte
// still-unknown prefix and the 60-item capacity) is right, not just close.
if (OFF.bank + BANK_OFF.items + NUM_BANK_ITEMS * BANK_ITEM_SIZE !== OFF.guild_card) {
  throw new Error("DC bank layout no longer lines up exactly with guildCard - offsets above need re-checking");
}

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
  // Named "present" in newserv's SaveFileSymbolChatEntryDCXB - a u32, not
  // necessarily a plain boolean (one of the fixture's blank, unnamed slots
  // reads nonzero here), so still exposed raw rather than asserting exact
  // value semantics this project hasn't independently confirmed.
  get present() { return this.buf.u32(this.o + SYMBOL_CHAT_OFF.present, false); }
  set present(v) { this.buf.setU32(this.o + SYMBOL_CHAT_OFF.present, v, false); }
  get name() { return decodeMarked(this.buf.bytes_(this.o + SYMBOL_CHAT_OFF.name, 24)); }
  set name(str) { this.buf.setBytes(this.o + SYMBOL_CHAT_OFF.name, encodeMarked(str, 24, "latin1")); }
  // The icon/drawing spec (color/shape bit flags, corner objects, face
  // parts, per newserv's SymbolChatT) isn't decoded field-by-field - exposed
  // as raw hex.
  get specHex() { return this.buf.hex(this.o + SYMBOL_CHAT_OFF.spec, SYMBOL_CHAT_ENTRY_SIZE - SYMBOL_CHAT_OFF.spec); }
  set specHex(hex) { this.buf.setHex(this.o + SYMBOL_CHAT_OFF.spec, SYMBOL_CHAT_ENTRY_SIZE - SYMBOL_CHAT_OFF.spec, hex); }

  toJSON() {
    return { present: this.present, name: this.name, specHex: this.specHex };
  }
}

// See the file-level comment for how this was found and confirmed (every
// item in a real 49-item bank decoded to a real, correctly-categorized item
// name). Same shape as GC's own BankItemSlotView/BankView (gcCharacter.js)
// - ItemData + amount + present per slot, num_items + meseta header - just
// little-endian and a 60-item capacity instead of GC's 200.
export class DcBankItemSlotView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
    this.data = new ItemDataView(bytes, offset + BANK_ITEM_OFF.data);
  }
  get amount() { return this.buf.u16(this.o + BANK_ITEM_OFF.amount, false); }
  set amount(v) { this.buf.setU16(this.o + BANK_ITEM_OFF.amount, v, false); }
  get present() { return this.buf.u16(this.o + BANK_ITEM_OFF.present, false) !== 0; }
  set present(v) { this.buf.setU16(this.o + BANK_ITEM_OFF.present, v ? 1 : 0, false); }

  clear() {
    this.buf.setBytes(this.o, new Uint8Array(BANK_ITEM_SIZE));
  }

  toJSON() {
    return { present: this.present, amount: this.amount, item: this.data.toJSON() };
  }
}

export class DcBankView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }
  get numItems() { return this.buf.u32(this.o + BANK_OFF.num_items, false); }
  set numItems(v) { this.buf.setU32(this.o + BANK_OFF.num_items, v, false); }
  get meseta() { return this.buf.u32(this.o + BANK_OFF.meseta, false); }
  set meseta(v) { this.buf.setU32(this.o + BANK_OFF.meseta, v, false); }
  slot(index) {
    if (index < 0 || index >= NUM_BANK_ITEMS) throw new RangeError("bank slot out of range");
    return new DcBankItemSlotView(this.buf.bytes, this.o + BANK_OFF.items + index * BANK_ITEM_SIZE);
  }
  get items() {
    return Array.from({ length: NUM_BANK_ITEMS }, (_, i) => this.slot(i));
  }

  // See InventoryView.compact() (gcCharacter.js) - same idea, applied to the
  // bank's 60 slots.
  compact() {
    const present = this.items.filter((s) => s.present).map((s) => this.buf.bytes_(s.o, BANK_ITEM_SIZE).slice());
    this.buf.bytes.fill(0, this.o + BANK_OFF.items, this.o + BANK_OFF.items + NUM_BANK_ITEMS * BANK_ITEM_SIZE);
    present.forEach((bytes, i) => this.buf.setBytes(this.o + BANK_OFF.items + i * BANK_ITEM_SIZE, bytes));
    this.numItems = present.length;
  }

  // See InventoryView.discardStaleSlotsBeyondCount() (gcCharacter.js) - same
  // real-file-observed issue, applied to the bank's 60 slots.
  discardStaleSlotsBeyondCount() {
    for (let i = this.numItems; i < NUM_BANK_ITEMS; i++) {
      this.slot(i).clear();
    }
  }

  toJSON() {
    return { numItems: this.numItems, meseta: this.meseta, items: this.items.slice(0, this.numItems).map((s) => s.toJSON()) };
  }
}

export class DcCharacterView {
  constructor(bytes) {
    this.buf = new BufferView(bytes);
    this.inventory = new InventoryView(bytes, OFF.inventory, false);
    this.disp = new DispDataView(bytes, OFF.disp, false);
    this.bank = new DcBankView(bytes, OFF.bank);
    this.guildCard = new DcGuildCardView(bytes, OFF.guild_card);
    this.symbolChats = Array.from(
      { length: NUM_SYMBOL_CHATS },
      (_, i) => new SymbolChatEntryView(bytes, OFF.symbol_chats + i * SYMBOL_CHAT_ENTRY_SIZE)
    );

    // shortcuts runs right up to serialNumber with no gap - same kind of
    // structural sanity check as the bank/guildCard one above, just done
    // here (rather than at module load) since serialNumber's offset is
    // relative to this specific buffer's length, not a fixed OFF constant.
    const shortcutsEnd = OFF.shortcuts + NUM_SHORTCUTS * SHORTCUT_ENTRY_SIZE;
    if (shortcutsEnd !== bytes.length - 0x24) {
      throw new Error("DC shortcuts layout no longer lines up exactly with serialNumber - offsets above need re-checking");
    }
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

  // Dreamcast PPP dial-up credentials (newserv's ppp_username/ppp_password -
  // see the file-level comment). ppp_username is shaped like
  // `<12 hex chars>@<domain>` in every real example seen.
  get pppUsername() { return decodeAscii(this.buf.bytes_(OFF.ppp_username, PPP_USERNAME_SIZE)); }
  set pppUsername(v) { this.buf.setBytes(OFF.ppp_username, encodeAscii(v, PPP_USERNAME_SIZE)); }
  get pppPassword() { return decodeAscii(this.buf.bytes_(OFF.ppp_password, PPP_PASSWORD_SIZE)); }
  set pppPassword(v) { this.buf.setBytes(OFF.ppp_password, encodeAscii(v, PPP_PASSWORD_SIZE)); }

  // QuestFlagsV1 (see the file-level comment) - not decoded into individual
  // quest flags, exposed as raw hex.
  get questFlagsHex() {
    return this.buf.hex(OFF.quest_flags, QUEST_FLAGS_SIZE);
  }
  get guildCardTailGapHex() {
    return this.buf.hex(OFF.guild_card_tail_gap, GUILD_CARD_TAIL_GAP_SIZE);
  }
  // 20 x SaveFileShortcutEntryDC (see the file-level comment) - not decoded
  // per-entry, exposed as raw hex. Runs right up to serialNumber with no
  // gap (checked in the constructor above).
  get shortcutsHex() {
    return this.buf.hex(OFF.shortcuts, NUM_SHORTCUTS * SHORTCUT_ENTRY_SIZE);
  }

  // Only the first ~8 bytes of each 16-byte field are ever populated in
  // real data seen so far - see the file-level comment for how these were
  // found/confirmed.
  get serialNumber() { return decodeAscii(this.buf.bytes_(this.buf.bytes.length - 0x24, 16)); }
  set serialNumber(v) { this.buf.setBytes(this.buf.bytes.length - 0x24, encodeAscii(v, 16)); }
  get accessKey() { return decodeAscii(this.buf.bytes_(this.buf.bytes.length - 0x14, 16)); }
  set accessKey(v) { this.buf.setBytes(this.buf.bytes.length - 0x14, encodeAscii(v, 16)); }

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
      pppUsername: this.pppUsername,
      pppPassword: this.pppPassword,
      questFlagsHex: this.questFlagsHex,
      bank: this.bank.toJSON(),
      guildCard: this.guildCard.toJSON(),
      guildCardTailGapHex: this.guildCardTailGapHex,
      symbolChats: this.symbolChats.map((s) => s.toJSON()),
      shortcutsHex: this.shortcutsHex,
      serialNumber: this.serialNumber,
      accessKey: this.accessKey,
    };
  }
}
