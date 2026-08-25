// PSO Episode III: C.A.R.D. Revolution character file (PSO3_CHARACTER).
//
// Layout ported from newserv's PSOGCEp3CharacterFile (src/SaveFileFormats.hh)
// and Episode3::PlayerConfig (src/Episode3/DataIndexes.hh), and verified
// field-by-field against a real PAL save: total size, the 0xA205B064
// signature in every occupied slot, and - the strongest check - the card
// collection decrypting to sane values (a freshly-started character comes out
// as exactly one copy each of 97 distinct cards; wrong-key noise would average
// 127 per byte with many counts above the game's own limits).
//
// The outer container is the ordinary GameCube save cipher, identical to
// Episodes I & II - see src/gci.js. What's different is *inside*: the card
// collection has a second, independent layer of obfuscation on top.

import { BufferView } from "./binary.js";
import { decodeMarked, encodeMarked, decodeAscii, encodeAscii } from "./text.js";

export const CHARACTER_FILE_SIZE = 0x194b0;
export const CHARACTER_SIZE = 0x39b4;
export const NUM_CHARACTER_SLOTS = 7;
export const NUM_DECKS = 25;
export const DECK_SIZE = 0x84;
export const DECK_CARD_SLOTS = 50;
// card_counts is 1000 bytes even though card IDs only reach 0x2E3 (739) - see
// newserv's note that the game sized this array for its checksum logic rather
// than for the real card count.
export const NUM_RARE_TOKENS = 450;
export const NUM_CARD_IDS = 1000;
export const SIGNATURE = 0xa205b064;

const CHARACTERS_OFFSET = 4;

const FILE_OFF = {
  checksum: 0,
  serial_number: 0x193f0,
  access_key: 0x19400,
  password: 0x19410,
  bgm_test_songs_unlocked: 0x19420,
  save_count: 0x19428,
  card_rank_override_flags: 0x1942c, // 0x80
  round2_seed: 0x194ac,
};

const CHAR_OFF = {
  inventory: 0x0000,
  disp: 0x034c,
  validation_flags: 0x041c,
  creation_timestamp: 0x0420,
  signature: 0x0424,
  play_time_seconds: 0x0428,
  option_flags: 0x042c,
  save_count: 0x0430,
  ppp_username: 0x0434, // 0x1C
  ppp_password: 0x0450, // 0x10
  seq_vars: 0x0460, // 0x400 - Ep3 quest progress bits (maps/decks unlocked, VIP card)
  death_count: 0x0860,
  bank: 0x0864,
  guild_card: 0x08cc, // GuildCardGCBE, 0x90
  symbol_chats: 0x095c,
  chat_shortcuts: 0x0d7c,
  auto_reply: 0x140c, // 0xAC, MARKED
  info_board: 0x14b8, // 0xAC, MARKED
  battle_records: 0x1564,
  challenge_record_stats: 0x1580,
  ep3_config: 0x1658,
};

// Offsets within Episode3::PlayerConfig.
const CFG_OFF = {
  rank_text: 0x0000, // 12, MARKED - set by the server's B7 command
  scenario_progress: 0x0078, // 0x30 x u32 (maps to quest_counters on Ep1&2)
  is_encrypted: 0x0154,
  basis: 0x0155,
  card_counts: 0x0158, // 1000 bytes, one per card ID
  card_count_checksums: 0x0540, // 50 x u16
  rare_tokens: 0x05a4, // 450 x u64
  unknown_a7: 0x13b4, // 0x80
  decks: 0x1434, // 25 x DECK_SIZE
  offline_clv_exp: 0x2120,
  online_clv_exp: 0x2124,
};

// The obfuscated span: card_counts through to the start of decks. Decks
// themselves are stored in the clear.
const PROVENANCE_TAG = 0x45334544;

const ENCRYPTED_START = CFG_OFF.card_counts;
const ENCRYPTED_END = CFG_OFF.decks;

const DECK_OFF = {
  name: 0x00, // 0x10, MARKED
  client_id: 0x10,
  card_ids: 0x14, // 50 x le_uint16
  year: 0x7c,
  month: 0x7e,
  day: 0x7f,
  hour: 0x80,
  minute: 0x81,
  second: 0x82,
};

// GuildCardGCBE, same struct Episodes I & II use.
const GC_OFF = { guild_card_number: 4, name: 8, description: 0x20, present: 0x8c, language: 0x8d, section_id: 0x8e, char_class: 0x8f };

// PlayerDispDataV123BE - shared with Episodes I & II, so the same offsets apply.
const DISP_OFF = { visual: 0x24 };
const VISUAL_OFF = { name: 0x00 }; // 0x10, MARKED

// The game's own obfuscation of the card collection: a byte-at-a-time XOR
// against a linear congruential keystream seeded by `basis`. Ported from
// newserv's decrypt_trivial_gci_data. It's an involution - the same routine
// both encrypts and decrypts - so there's only one function here.
//
// This is not the save's encryption (that's the outer GCI cipher). It's a
// second layer the game applies to the card collection specifically, one of
// several anti-memory-editing measures Sega built into Episode III.
export function applyTrivialCipher(bytes, basis) {
  const out = new Uint8Array(bytes);
  let key = (basis + 0x80) & 0xff;
  for (let i = 0; i < out.length; i++) {
    key = (key * 5 + 1) & 0xff;
    out[i] ^= key;
  }
  return out;
}

export class Ep3DeckView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }

  get name() { return decodeMarked(this.buf.bytes_(this.o + DECK_OFF.name, 0x10)); }
  set name(str) { this.buf.setBytes(this.o + DECK_OFF.name, encodeMarked(str, 0x10, "latin1")); }
  get clientId() { return this.buf.u32(this.o + DECK_OFF.client_id, true); }

  // Big-endian, like the rest of the file.
  //
  // newserv's DeckDefinition annotates these as `le_uint16_t` (and `year`
  // likewise), but that does not match real save data: read big-endian, all
  // 155 card IDs across this project's reference save's five built decks are
  // both real card IDs and cards that character actually owns, and the deck
  // timestamp reads 2005. Read little-endian, not one of the 155 is even a
  // valid card ID and the year reads 54535. The annotation may well be right
  // for the network-command context newserv mostly uses this struct in; it is
  // wrong for the on-disk save, so this reads what the file actually contains.
  cardId(index) { return this.buf.u16(this.o + DECK_OFF.card_ids + index * 2, true); }
  setCardId(index, v) { this.buf.setU16(this.o + DECK_OFF.card_ids + index * 2, v, true); }

  // The stored list runs until the first zero entry. The first ID is the
  // story character (SC) card, which the game excludes from the deck limit,
  // so a legal deck holds an SC card plus 30 others.
  //
  // Slots the player has never saved over hold 0xFF-range filler rather than
  // zeroes, so those terminate the list too - otherwise an untouched "Default"
  // deck reads as a full 50 entries of nonsense IDs.
  get cardIds() {
    const ids = [];
    for (let i = 0; i < DECK_CARD_SLOTS; i++) {
      const id = this.cardId(i);
      if (id === 0 || id >= 0xff00) break;
      ids.push(id);
    }
    return ids;
  }

  get isEmpty() {
    const first = this.cardId(0);
    return first === 0 || first >= 0xff00;
  }

  // Marks the slot empty again by zeroing the same one value isEmpty itself
  // checks. Nothing else in the struct needs touching - the name and every
  // other field are dead bytes once this is zero, exactly as they are on a
  // slot that was never saved over in the first place.
  clear() {
    this.setCardId(0, 0);
  }

  // Writes a full deck body in one call: the given IDs (index 0 is the SC
  // card), then a single terminating zero. Slots after that stay whatever
  // they were - cardIds only ever reads up to the first zero/0xff00 entry,
  // so anything past the terminator is dead weight, not worth normalizing.
  setCardIds(ids) {
    if (ids.length >= DECK_CARD_SLOTS) throw new Error(`deck can hold at most ${DECK_CARD_SLOTS - 1} cards`);
    ids.forEach((id, i) => this.setCardId(i, id));
    this.setCardId(ids.length, 0);
  }

  get modified() {
    const year = this.buf.u16(this.o + DECK_OFF.year, true);
    if (year === 0 || year === 0xffff) return null;
    const pad = (n) => String(n).padStart(2, "0");
    return `${year}-${pad(this.buf.u8(this.o + DECK_OFF.month))}-${pad(this.buf.u8(this.o + DECK_OFF.day))} ` +
      `${pad(this.buf.u8(this.o + DECK_OFF.hour))}:${pad(this.buf.u8(this.o + DECK_OFF.minute))}`;
  }

  toJSON() {
    return { name: this.name, clientId: this.clientId, cardIds: this.cardIds, modified: this.modified };
  }
}

export class Ep3CharacterView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
    this.cfg = offset + CHAR_OFF.ep3_config;
  }

  get isEmpty() { return this.buf.u32(this.o + CHAR_OFF.signature, true) !== SIGNATURE; }
  get signature() { return this.buf.u32(this.o + CHAR_OFF.signature, true); }

  get name() { return decodeMarked(this.buf.bytes_(this.o + CHAR_OFF.disp + DISP_OFF.visual + VISUAL_OFF.name, 0x10)); }
  set name(str) { this.buf.setBytes(this.o + CHAR_OFF.disp + DISP_OFF.visual + VISUAL_OFF.name, encodeMarked(str, 0x10, "latin1")); }

  get creationTimestamp() { return this.buf.u32(this.o + CHAR_OFF.creation_timestamp, true); }
  get playTimeSeconds() { return this.buf.u32(this.o + CHAR_OFF.play_time_seconds, true); }
  set playTimeSeconds(v) { this.buf.setU32(this.o + CHAR_OFF.play_time_seconds, v, true); }
  get saveCount() { return this.buf.u32(this.o + CHAR_OFF.save_count, true); }
  get deathCount() { return this.buf.u32(this.o + CHAR_OFF.death_count, true); }

  get guildCardNumber() { return this.buf.u32(this.o + CHAR_OFF.guild_card + GC_OFF.guild_card_number, true); }
  get guildCardName() { return decodeAscii(this.buf.bytes_(this.o + CHAR_OFF.guild_card + GC_OFF.name, 0x18)); }

  get autoReply() { return decodeMarked(this.buf.bytes_(this.o + CHAR_OFF.auto_reply, 0xac)); }
  get infoBoard() { return decodeMarked(this.buf.bytes_(this.o + CHAR_OFF.info_board, 0xac)); }

  // Battle level. newserv: CLv = (exp / 100) + 1.
  get offlineClvExp() { return this.buf.u32(this.cfg + CFG_OFF.offline_clv_exp, true); }
  set offlineClvExp(v) { this.buf.setU32(this.cfg + CFG_OFF.offline_clv_exp, v, true); }
  get onlineClvExp() { return this.buf.u32(this.cfg + CFG_OFF.online_clv_exp, true); }
  set onlineClvExp(v) { this.buf.setU32(this.cfg + CFG_OFF.online_clv_exp, v, true); }
  get offlineClv() { return Math.floor(this.offlineClvExp / 100) + 1; }
  get onlineClv() { return Math.floor(this.onlineClvExp / 100) + 1; }

  get rankText() { return decodeMarked(this.buf.bytes_(this.cfg + CFG_OFF.rank_text, 12)); }

  get isCardCollectionEncrypted() { return this.buf.u8(this.cfg + CFG_OFF.is_encrypted) === 1; }
  get cardCollectionBasis() { return this.buf.u8(this.cfg + CFG_OFF.basis); }

  // The obfuscated span, deobfuscated into a private copy. Everything that
  // reads or writes inside it goes through here, so the cipher round trip is
  // expressed once rather than repeated at each field.
  readSpan() {
    const span = this.buf.bytes_(this.cfg + ENCRYPTED_START, ENCRYPTED_END - ENCRYPTED_START);
    return this.isCardCollectionEncrypted ? applyTrivialCipher(span, this.cardCollectionBasis) : new Uint8Array(span);
  }

  writeSpan(plain) {
    const stored = this.isCardCollectionEncrypted ? applyTrivialCipher(plain, this.cardCollectionBasis) : plain;
    this.buf.setBytes(this.cfg + ENCRYPTED_START, stored);
  }

  // Returns a plain copy of the card collection: counts[cardId] = how many
  // copies are held. Deobfuscated if the file says it's obfuscated.
  get cardCounts() {
    return this.readSpan().subarray(0, NUM_CARD_IDS);
  }

  // Writes the collection back, re-applying the obfuscation and refreshing the
  // game's own count checksums. `counts` must be NUM_CARD_IDS long.
  setCardCounts(counts) {
    if (counts.length !== NUM_CARD_IDS) {
      throw new Error(`expected ${NUM_CARD_IDS} card counts, got ${counts.length}`);
    }
    // Work on the deobfuscated span so the bytes after card_counts (the
    // checksums and rare-card tokens) survive untouched.
    const plain = this.readSpan();
    plain.set(counts, 0);
    writeCardCountChecksums(plain);
    this.writeSpan(plain);
  }

  // One token per copy of each rare card. The game recounts rare cards from
  // these, so a count written without matching tokens is a claim it will
  // overwrite; keeping them in step is what makes a rare edit stick.
  get rareTokens() {
    const plain = this.readSpan();
    const at = CFG_OFF.rare_tokens - ENCRYPTED_START;
    const dv = new DataView(plain.buffer, plain.byteOffset, plain.length);
    const out = [];
    for (let i = 0; i < NUM_RARE_TOKENS; i++) out.push(dv.getBigUint64(at + i * 8, false));
    return out;
  }

  setRareTokens(tokens) {
    if (tokens.length > NUM_RARE_TOKENS) {
      throw new Error(`the save holds ${NUM_RARE_TOKENS} rare tokens, got ${tokens.length}`);
    }
    const plain = this.readSpan();
    const at = CFG_OFF.rare_tokens - ENCRYPTED_START;
    const dv = new DataView(plain.buffer, plain.byteOffset, plain.length);
    for (let i = 0; i < NUM_RARE_TOKENS; i++) {
      dv.setBigUint64(at + i * 8, i < tokens.length ? tokens[i] : 0n, false);
    }
    this.writeSpan(plain);
  }

  get provenance() {
    const plain = this.readSpan();
    const at = CFG_OFF.unknown_a7 - ENCRYPTED_START;
    const dv = new DataView(plain.buffer, plain.byteOffset, plain.length);
    if (dv.getUint32(at, false) !== PROVENANCE_TAG) return null;
    return { revisions: dv.getUint32(at + 4, false) };
  }

  recordProvenance() {
    const plain = this.readSpan();
    const at = CFG_OFF.unknown_a7 - ENCRYPTED_START;
    const dv = new DataView(plain.buffer, plain.byteOffset, plain.length);
    const seen = dv.getUint32(at, false) === PROVENANCE_TAG ? dv.getUint32(at + 4, false) : 0;
    dv.setUint32(at, PROVENANCE_TAG, false);
    dv.setUint32(at + 4, Math.min(seen + 1, 0xffffffff), false);
    this.writeSpan(plain);
  }

  deck(index) {
    if (index < 0 || index >= NUM_DECKS) throw new RangeError("deck index out of range");
    return new Ep3DeckView(this.buf.bytes, this.cfg + CFG_OFF.decks + index * DECK_SIZE);
  }
  get decks() { return Array.from({ length: NUM_DECKS }, (_, i) => this.deck(i)); }

  toJSON() {
    if (this.isEmpty) return { empty: true };
    const counts = this.cardCounts;
    let distinct = 0;
    let total = 0;
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] > 0) { distinct++; total += counts[i]; }
    }
    return {
      name: this.name,
      creationTimestamp: this.creationTimestamp,
      playTimeSeconds: this.playTimeSeconds,
      saveCount: this.saveCount,
      deathCount: this.deathCount,
      guildCardNumber: this.guildCardNumber,
      offlineClv: this.offlineClv,
      onlineClv: this.onlineClv,
      rankText: this.rankText,
      cardCollection: { distinctCards: distinct, totalCopies: total, obfuscated: this.isCardCollectionEncrypted },
      decks: this.decks.filter((d) => !d.isEmpty).map((d) => d.toJSON()),
    };
  }
}

// The game's own checksum over the card collection, reproduced exactly -
// including its bug. It sums card_counts[0..19] into checksums[0], then
// [50..69] into [1], [100..119] into [2], and so on: a stride of 50 over runs
// of 20, so only 40% of the array is actually covered and later entries read
// past card_counts into the following fields. newserv reads this as a
// copy/paste error (a stride of 20 would have covered the array exactly).
// Reproduced rather than corrected, since the game compares against its own
// result.
export function writeCardCountChecksums(plainSpan) {
  const dv = new DataView(plainSpan.buffer, plainSpan.byteOffset, plainSpan.byteLength);
  const checksumsAt = CFG_OFF.card_count_checksums - ENCRYPTED_START;
  for (let i = 0; i < 50; i++) {
    let sum = 0;
    for (let j = 0; j < 20; j++) {
      const idx = i * 50 + j;
      if (idx < plainSpan.length) sum += plainSpan[idx];
    }
    dv.setUint16(checksumsAt + i * 2, sum & 0xffff, false);
  }
}

export class Ep3CharacterFileView {
  constructor(bytes) {
    if (bytes.length !== CHARACTER_FILE_SIZE) {
      throw new Error(`expected ${CHARACTER_FILE_SIZE} bytes for an Episode III character file, got ${bytes.length}`);
    }
    this.buf = new BufferView(bytes);
  }

  get checksum() { return this.buf.u32(FILE_OFF.checksum, true); }
  set checksum(v) { this.buf.setU32(FILE_OFF.checksum, v, true); }

  character(index) {
    if (index < 0 || index >= NUM_CHARACTER_SLOTS) throw new RangeError("character slot out of range");
    return new Ep3CharacterView(this.buf.bytes, CHARACTERS_OFFSET + index * CHARACTER_SIZE);
  }
  get characters() { return Array.from({ length: NUM_CHARACTER_SLOTS }, (_, i) => this.character(i)); }

  get serialNumber() { return decodeAscii(this.buf.bytes_(FILE_OFF.serial_number, 0x10)); }
  set serialNumber(v) { this.buf.setBytes(FILE_OFF.serial_number, encodeAscii(v, 0x10)); }
  get accessKey() { return decodeAscii(this.buf.bytes_(FILE_OFF.access_key, 0x10)); }
  set accessKey(v) { this.buf.setBytes(FILE_OFF.access_key, encodeAscii(v, 0x10)); }
  get password() { return decodeAscii(this.buf.bytes_(FILE_OFF.password, 0x10)); }
  set password(v) { this.buf.setBytes(FILE_OFF.password, encodeAscii(v, 0x10)); }
  get saveCount() { return this.buf.u32(FILE_OFF.save_count, true); }

  // Per-card offline rank overrides. 999 bits, one per card ID, MSB-first
  // within each byte. Where a card's bit is set, offline play replaces its
  // rank: S/SS/E/D2 become D2, anything else becomes D1. Online play always
  // uses the card's real rank. newserv notes the game clears this array and
  // rebuilds it from the server's own card definitions (the B8 command) when
  // it receives them, so it's the mechanism Sega had for disabling cards
  // offline - apparently never actually used.
  cardRankOverride(cardId) {
    if (cardId < 0 || cardId >= NUM_CARD_IDS) return false;
    const byte = this.buf.u8(FILE_OFF.card_rank_override_flags + (cardId >> 3));
    return (byte & (0x80 >> (cardId & 7))) !== 0;
  }

  // The rank this card actually plays at offline, given the override above.
  offlineRankFor(cardId, rank) {
    if (!this.cardRankOverride(cardId)) return rank;
    return ["S", "SS", "E", "D2"].includes(rank) ? "D2" : "D1";
  }

  toJSON() {
    return {
      serialNumber: this.serialNumber,
      saveCount: this.saveCount,
      characters: this.characters.map((c) => c.toJSON()),
    };
  }
}
