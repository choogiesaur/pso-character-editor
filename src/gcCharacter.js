import { BufferView } from "./binary.js";
import { decodeMarked, encodeMarked, encodeMessage, decodeAscii, encodeAscii } from "./text.js";
import { ItemDataView } from "./itemData.js";
import { StoryFlagsView } from "./storyFlags.js";
import { ToolDetailsView, maxToolStackSize } from "./itemDetails.js";

// Field layout for PSOGCCharacterFile and PSOGCCharacterFile::Character, as
// documented in newserv's src/SaveFileFormats.hh, src/PlayerInventory.hh and
// src/PlayerSubordinates.hh (fuzziqersoftware/newserv). All multi-byte
// integers in this file are big-endian, since this is the GameCube layout.
// Offsets below are relative to the start of the structure named in the
// section header.

export const CHARACTER_SIZE = 0x2798;
export const CHARACTER_FILE_SIZE = 0x1156c;
// The character-file container has physical room for 7 character structs
// (matching the shared struct newserv uses across platforms), but PSO GC
// itself only ever shows/uses 4 character slots per memory card block -
// confirmed empirically across every real GC save examined so far, where
// slots 4-6 are always empty (signature field zero). Capped here rather
// than left at 7 so the live editor's tab strip and the JSON dump both
// reflect what GC actually supports, instead of exposing 3 slots the game
// itself never populates.
const NUM_CHARACTER_SLOTS = 4;
const CHARACTERS_OFFSET = 4;

const INVENTORY_ITEM_SIZE = 0x1c;
const NUM_INVENTORY_ITEMS = 30;
const BANK_ITEM_SIZE = 0x18;
const NUM_BANK_ITEMS = 200;

// Offsets within Character (0x2798 bytes total)
const OFF = {
  inventory: 0x0000,
  disp: 0x034c,
  flags: 0x041c,
  creation_timestamp: 0x0420,
  signature: 0x0424,
  play_time_seconds: 0x0428,
  option_flags: 0x042c,
  save_count: 0x0430,
  unknown_a2: 0x0434, // 0x1C
  unknown_a3: 0x0450, // 0x10
  quest_flags: 0x0460, // 0x200
  death_count: 0x0660,
  bank: 0x0664, // 0x12C8
  guild_card: 0x192c, // 0x90
  symbol_chats: 0x19bc, // 0x420
  shortcuts: 0x1ddc, // 0x690
  auto_reply: 0x246c, // 0xAC, MARKED text
  info_board: 0x2518, // 0xAC, MARKED text
  battle_records: 0x25c4, // 0x18
  unknown_a4: 0x25dc, // 0x4
  challenge_records: 0x25e0, // 0x100
  tech_menu_shortcuts: 0x26e0, // 0x28
  choice_search_config: 0x2708, // 0x18
  unknown_a6: 0x2720, // 0x10
  quest_counters: 0x2730, // 0x40 (16 x u32)
  offline_battle_records: 0x2770, // 0x18
  unknown_a7: 0x2788, // 0x4
  unknown_f6: 0x278c,
  unknown_f7: 0x2790,
  unknown_f8: 0x2794,
};

// Offsets within PlayerInventoryT (0x34C bytes)
const INV_OFF = { num_items: 0, hp_from_materials: 1, tp_from_materials: 2, language: 3, items: 4 };
// Offsets within PlayerInventoryItemT (0x1C bytes)
const INV_ITEM_OFF = { present: 0, unknown_a1: 1, extension_data1: 2, extension_data2: 3, flags: 4, data: 8 };

// extension_data1/2 don't describe the item in their slot. Since PSO V2 the
// game stripes unrelated per-character arrays across the 30 slots there, by
// slot position (see the note at the top of newserv's src/PlayerInventory.hh):
//   slots 0-19 extension_data1: technique levels above 15
//   slots 0-3 / 4-7 extension_data2: flags / last-saved timestamp
//   slots 8-12 extension_data2: power, mind, evade, def, luck materials used
// So these bytes must stay put when items are cleared or moved.
const STAT_MATERIAL_SLOTS = { power: 8, mind: 9, evade: 10, def: 11, luck: 12 };
// The stat each material raises. HP and TP materials aren't here because the
// saved HP stat doesn't include them.
export const MATERIAL_STATS = { power: "atp", mind: "mst", evade: "evp", def: "dfp", luck: "lck" };
export const STAT_PER_MATERIAL = 2;
export const NUM_TECHNIQUES = 19;
export const MAX_TECHNIQUE_LEVEL = 30;
const MAX_V1_TECHNIQUE_LEVEL = 15;
const TECHNIQUE_NOT_LEARNED = 0xff;

// Offsets within PlayerDispDataDCPCV3T (0xD0 bytes)
const DISP_OFF = { stats: 0x00, visual: 0x24, config: 0x74, technique_levels_v1: 0xbc };
// Offsets within PlayerStatsT (0x24 bytes)
const STATS_OFF = { char_stats: 0, esp: 0x0e, height: 0x10, unknown_a3: 0x14, level: 0x18, experience: 0x1c, meseta: 0x20 };
// Offsets within CharacterStatsT (0x0E bytes)
const CSTATS_OFF = { atp: 0, mst: 2, evp: 4, hp: 6, dfp: 8, ata: 0x0a, lck: 0x0c };
// Offsets within PlayerVisualConfigT (0x50 bytes)
const VISUAL_OFF = {
  name: 0x00, // 0x10, MARKED
  unknown_a2: 0x10, // 8
  name_color: 0x18,
  extra_model: 0x1c,
  unused: 0x1d, // 0xF
  name_color_checksum: 0x2c,
  section_id: 0x30,
  char_class: 0x31,
  validation_flags: 0x32,
  version: 0x33,
  class_flags: 0x34,
  costume: 0x38,
  skin: 0x3a,
  face: 0x3c,
  head: 0x3e,
  hair: 0x40,
  hair_r: 0x42,
  hair_g: 0x44,
  hair_b: 0x46,
  proportion_x: 0x48,
  proportion_y: 0x4c,
};

// Offsets within PlayerBankT (0x12C8 bytes)
const BANK_OFF = { num_items: 0, meseta: 4, items: 8 };
// Offsets within PlayerBankItemT (0x18 bytes)
const BANK_ITEM_OFF = { data: 0, amount: 0x14, present: 0x16 };

// Offsets within GuildCardGCT (0x90 bytes)
const GC_OFF = { player_tag: 0, guild_card_number: 4, name: 8, description: 0x20, present: 0x8c, language: 0x8d, section_id: 0x8e, char_class: 0x8f };

export const CHAR_CLASS_NAMES = [
  "HUmar", "HUnewearl", "HUcast", "RAmar", "RAcast", "RAcaseal",
  "FOmarl", "FOnewm", "FOnewearl", "HUcaseal", "FOmar", "RAmarl",
];

// Male 1, female 2, human 4, newman 8, android 0x10, hunter 0x20, ranger 0x40,
// force 0x80. In CHAR_CLASS_NAMES order; from the game's own table.
const CLASS_FLAGS = [0x25, 0x2a, 0x31, 0x45, 0x51, 0x52, 0x86, 0x89, 0x8a, 0x32, 0x85, 0x46];

export const SECTION_ID_NAMES = [
  "Viridia", "Greenill", "Skyly", "Bluefull", "Purplenum",
  "Pinkal", "Redria", "Oran", "Yellowboze", "Whitill",
];

// How many costumes, skins, faces, heads and hairstyles each class has on
// GC (newserv's v3_v4_class_maxes). Androids have only skins and heads.
const HUMANOID_APPEARANCE = { costume: 18, skin: 4, face: 5, head: 0, hair: 10 };
const ANDROID_APPEARANCE = { costume: 0, skin: 25, face: 0, head: 5, hair: 0 };
const ANDROID_CLASSES = ["HUcast", "RAcast", "RAcaseal", "HUcaseal"];
export function appearanceCounts(charClass) {
  return ANDROID_CLASSES.includes(CHAR_CLASS_NAMES[charClass]) ? ANDROID_APPEARANCE : HUMANOID_APPEARANCE;
}

// CharacterStatsT/PlayerVisualConfigT/PlayerDispDataDCPCV3T are templated in
// newserv purely on endianness (see src/PlayerSubordinates.hh) - the exact
// same field layout is shared by GC (big-endian) and DC/PC (little-endian),
// confirmed against a real decrypted DC character (name, stats, and the
// 0xA205B064 signature magic constant all landed exactly where this layout
// predicts). `isBigEndian` defaults to true to preserve the existing GC
// behavior of every current caller.
export class CharacterStatsView {
  constructor(bytes, offset, isBigEndian = true) {
    this.buf = new BufferView(bytes);
    this.o = offset;
    this.be = isBigEndian;
  }
  get atp() { return this.buf.u16(this.o + CSTATS_OFF.atp, this.be); }
  set atp(v) { this.buf.setU16(this.o + CSTATS_OFF.atp, v, this.be); }
  get mst() { return this.buf.u16(this.o + CSTATS_OFF.mst, this.be); }
  set mst(v) { this.buf.setU16(this.o + CSTATS_OFF.mst, v, this.be); }
  get evp() { return this.buf.u16(this.o + CSTATS_OFF.evp, this.be); }
  set evp(v) { this.buf.setU16(this.o + CSTATS_OFF.evp, v, this.be); }
  get hp() { return this.buf.u16(this.o + CSTATS_OFF.hp, this.be); }
  set hp(v) { this.buf.setU16(this.o + CSTATS_OFF.hp, v, this.be); }
  get dfp() { return this.buf.u16(this.o + CSTATS_OFF.dfp, this.be); }
  set dfp(v) { this.buf.setU16(this.o + CSTATS_OFF.dfp, v, this.be); }
  get ata() { return this.buf.u16(this.o + CSTATS_OFF.ata, this.be); }
  set ata(v) { this.buf.setU16(this.o + CSTATS_OFF.ata, v, this.be); }
  get lck() { return this.buf.u16(this.o + CSTATS_OFF.lck, this.be); }
  set lck(v) { this.buf.setU16(this.o + CSTATS_OFF.lck, v, this.be); }

  toJSON() {
    return { atp: this.atp, mst: this.mst, evp: this.evp, hp: this.hp, dfp: this.dfp, ata: this.ata, lck: this.lck };
  }
}

export class VisualConfigView {
  constructor(bytes, offset, isBigEndian = true) {
    this.buf = new BufferView(bytes);
    this.o = offset;
    this.be = isBigEndian;
  }
  get name() {
    return decodeMarked(this.buf.bytes_(this.o + VISUAL_OFF.name, 0x10));
  }
  set name(str) {
    this.buf.setBytes(this.o + VISUAL_OFF.name, encodeMarked(str, 0x10, "latin1"));
  }
  get nameColor() { return this.buf.u32(this.o + VISUAL_OFF.name_color, this.be); }
  set nameColor(v) { this.buf.setU32(this.o + VISUAL_OFF.name_color, v, this.be); }
  get sectionId() { return this.buf.u8(this.o + VISUAL_OFF.section_id); }
  set sectionId(v) { this.buf.setU8(this.o + VISUAL_OFF.section_id, v); }
  get sectionIdName() { return SECTION_ID_NAMES[this.sectionId] ?? `unknown(${this.sectionId})`; }
  get charClass() { return this.buf.u8(this.o + VISUAL_OFF.char_class); }
  set charClass(v) { this.buf.setU8(this.o + VISUAL_OFF.char_class, v); }
  // The game also keeps the class's sex, race and type as flags, and goes by
  // those in many places, such as whether a character can use techniques.
  // Appearance options the new class doesn't have go to 0, as the game does.
  changeClass(v) {
    this.charClass = v;
    if (CLASS_FLAGS[v] === undefined) return;
    this.classFlags = CLASS_FLAGS[v];
    for (const [key, count] of Object.entries(appearanceCounts(v))) {
      if (this[key] >= Math.max(count, 1)) this[key] = 0;
    }
  }
  get charClassName() { return CHAR_CLASS_NAMES[this.charClass] ?? `unknown(${this.charClass})`; }
  get classFlags() { return this.buf.u32(this.o + VISUAL_OFF.class_flags, this.be); }
  set classFlags(v) { this.buf.setU32(this.o + VISUAL_OFF.class_flags, v, this.be); }
  get costume() { return this.buf.u16(this.o + VISUAL_OFF.costume, this.be); }
  set costume(v) { this.buf.setU16(this.o + VISUAL_OFF.costume, v, this.be); }
  get skin() { return this.buf.u16(this.o + VISUAL_OFF.skin, this.be); }
  set skin(v) { this.buf.setU16(this.o + VISUAL_OFF.skin, v, this.be); }
  get face() { return this.buf.u16(this.o + VISUAL_OFF.face, this.be); }
  set face(v) { this.buf.setU16(this.o + VISUAL_OFF.face, v, this.be); }
  get head() { return this.buf.u16(this.o + VISUAL_OFF.head, this.be); }
  set head(v) { this.buf.setU16(this.o + VISUAL_OFF.head, v, this.be); }
  get hair() { return this.buf.u16(this.o + VISUAL_OFF.hair, this.be); }
  set hair(v) { this.buf.setU16(this.o + VISUAL_OFF.hair, v, this.be); }
  get hairR() { return this.buf.u16(this.o + VISUAL_OFF.hair_r, this.be); }
  set hairR(v) { this.buf.setU16(this.o + VISUAL_OFF.hair_r, v, this.be); }
  get hairG() { return this.buf.u16(this.o + VISUAL_OFF.hair_g, this.be); }
  set hairG(v) { this.buf.setU16(this.o + VISUAL_OFF.hair_g, v, this.be); }
  get hairB() { return this.buf.u16(this.o + VISUAL_OFF.hair_b, this.be); }
  set hairB(v) { this.buf.setU16(this.o + VISUAL_OFF.hair_b, v, this.be); }
  get proportionX() { return this.buf.f32(this.o + VISUAL_OFF.proportion_x, this.be); }
  set proportionX(v) { this.buf.setF32(this.o + VISUAL_OFF.proportion_x, v, this.be); }
  get proportionY() { return this.buf.f32(this.o + VISUAL_OFF.proportion_y, this.be); }
  set proportionY(v) { this.buf.setF32(this.o + VISUAL_OFF.proportion_y, v, this.be); }

  toJSON() {
    return {
      name: this.name,
      nameColor: this.nameColor.toString(16),
      sectionId: this.sectionId,
      charClass: this.charClass,
      charClassName: this.charClassName,
      costume: this.costume,
      skin: this.skin,
      face: this.face,
      head: this.head,
      hair: this.hair,
    };
  }
}

export class DispDataView {
  constructor(bytes, offset, isBigEndian = true) {
    this.buf = new BufferView(bytes);
    this.o = offset;
    this.be = isBigEndian;
    this.stats = new CharacterStatsView(bytes, offset + DISP_OFF.stats + STATS_OFF.char_stats, isBigEndian);
    this.visual = new VisualConfigView(bytes, offset + DISP_OFF.visual, isBigEndian);
  }
  get esp() { return this.buf.u16(this.o + DISP_OFF.stats + STATS_OFF.esp, this.be); }
  set esp(v) { this.buf.setU16(this.o + DISP_OFF.stats + STATS_OFF.esp, v, this.be); }
  get level() { return this.buf.u32(this.o + DISP_OFF.stats + STATS_OFF.level, this.be); }
  set level(v) { this.buf.setU32(this.o + DISP_OFF.stats + STATS_OFF.level, v, this.be); }
  get experience() { return this.buf.u32(this.o + DISP_OFF.stats + STATS_OFF.experience, this.be); }
  set experience(v) { this.buf.setU32(this.o + DISP_OFF.stats + STATS_OFF.experience, v, this.be); }
  get meseta() { return this.buf.u32(this.o + DISP_OFF.stats + STATS_OFF.meseta, this.be); }
  set meseta(v) { this.buf.setU32(this.o + DISP_OFF.stats + STATS_OFF.meseta, v, this.be); }

  // 20 bytes, one per technique (see TECHNIQUE_NAMES in itemDetails.js) -
  // 0xFF conventionally means "not learned". Exposed as raw bytes rather
  // than structured getters/setters since this editor doesn't have a UI for
  // it yet on either platform.
  get techniqueLevelsV1() {
    return this.buf.hex(this.o + DISP_OFF.technique_levels_v1, 0x14);
  }

  techniqueLevelV1(index) { return this.buf.u8(this.o + DISP_OFF.technique_levels_v1 + index); }
  setTechniqueLevelV1(index, v) { this.buf.setU8(this.o + DISP_OFF.technique_levels_v1 + index, v); }

  toJSON() {
    return {
      level: this.level,
      experience: this.experience,
      meseta: this.meseta,
      esp: this.esp,
      stats: this.stats.toJSON(),
      visual: this.visual.toJSON(),
      techniqueLevelsV1: this.techniqueLevelsV1,
    };
  }
}

export class InventoryItemSlotView {
  constructor(bytes, offset, isBigEndian = true) {
    this.buf = new BufferView(bytes);
    this.o = offset;
    this.be = isBigEndian;
    this.data = new ItemDataView(bytes, offset + INV_ITEM_OFF.data);
  }
  get present() { return this.buf.u8(this.o + INV_ITEM_OFF.present) !== 0; }
  set present(v) { this.buf.setU8(this.o + INV_ITEM_OFF.present, v ? 1 : 0); }
  get flags() { return this.buf.u32(this.o + INV_ITEM_OFF.flags, this.be); }
  set flags(v) { this.buf.setU32(this.o + INV_ITEM_OFF.flags, v, this.be); }
  get equipped() { return (this.flags & 8) !== 0; }
  set equipped(v) { this.flags = v ? this.flags | 8 : this.flags & ~8; }

  // Unlike bank items, inventory items have no dedicated "amount" field -
  // stackable tools store their count in the item's own data1[5] byte
  // (ItemData::get_tool_item_amount/set_tool_item_amount), and everything
  // else is inherently a single item. Different tool types have different
  // max stack sizes (see maxToolStackSize) - anything at or below 1 isn't
  // actually stackable, so its data1[5] byte means something else (or
  // nothing) and shouldn't be read/written as a count.
  get amount() {
    if (this.data.category !== 0x03 || maxToolStackSize(this.data.type) <= 1) return 1;
    return new ToolDetailsView(this.data.buf.bytes, this.data.o).stackCount;
  }
  set amount(v) {
    if (this.data.category !== 0x03 || maxToolStackSize(this.data.type) <= 1) return;
    new ToolDetailsView(this.data.buf.bytes, this.data.o).stackCount = v;
  }

  // The slot's item (present flag, equip flags, item data) without
  // the extension bytes, which belong to the slot position (see INV_ITEM_OFF).
  get itemBytes() { return this.buf.bytes_(this.o, INVENTORY_ITEM_SIZE).slice(); }
  set itemBytes(bytes) {
    this.buf.setBytes(this.o, bytes.subarray(0, INV_ITEM_OFF.extension_data1));
    this.buf.setBytes(this.o + INV_ITEM_OFF.flags, bytes.subarray(INV_ITEM_OFF.flags));
  }

  get extensionData1() { return this.buf.u8(this.o + INV_ITEM_OFF.extension_data1); }
  set extensionData1(v) { this.buf.setU8(this.o + INV_ITEM_OFF.extension_data1, v); }
  get extensionData2() { return this.buf.u8(this.o + INV_ITEM_OFF.extension_data2); }
  set extensionData2(v) { this.buf.setU8(this.o + INV_ITEM_OFF.extension_data2, v); }

  // Empties the slot, leaving its extension bytes alone.
  clear() {
    this.itemBytes = new Uint8Array(INVENTORY_ITEM_SIZE);
  }

  toJSON() {
    return { present: this.present, equipped: this.equipped, amount: this.amount, item: this.data.toJSON() };
  }
}

export class InventoryView {
  constructor(bytes, offset, isBigEndian = true) {
    this.buf = new BufferView(bytes);
    this.o = offset;
    this.be = isBigEndian;
  }
  // Materials used. HP and TP are stored as the points gained (2 per
  // material), the rest as plain counts. V1 (Dreamcast) tracks only HP and TP.
  material(which) {
    if (which === "hp") return this.buf.u8(this.o + INV_OFF.hp_from_materials) >> 1;
    if (which === "tp") return this.buf.u8(this.o + INV_OFF.tp_from_materials) >> 1;
    return this.slot(STAT_MATERIAL_SLOTS[which]).extensionData2;
  }
  setMaterial(which, count) {
    if (which === "hp") this.buf.setU8(this.o + INV_OFF.hp_from_materials, count << 1);
    else if (which === "tp") this.buf.setU8(this.o + INV_OFF.tp_from_materials, count << 1);
    else this.slot(STAT_MATERIAL_SLOTS[which]).extensionData2 = count;
  }

  get numItems() { return this.buf.u8(this.o + INV_OFF.num_items); }
  set numItems(v) { this.buf.setU8(this.o + INV_OFF.num_items, v); }
  slot(index) {
    if (index < 0 || index >= NUM_INVENTORY_ITEMS) throw new RangeError("inventory slot out of range");
    return new InventoryItemSlotView(this.buf.bytes, this.o + INV_OFF.items + index * INVENTORY_ITEM_SIZE, this.be);
  }
  get items() {
    return Array.from({ length: NUM_INVENTORY_ITEMS }, (_, i) => this.slot(i));
  }

  // The game requires items to be packed contiguously from slot 0 with
  // numItems set to match - there's no "gaps" concept. This moves every
  // present slot (in its current order) to the front, clears the rest, and
  // sets numItems accordingly, so slots can be freely filled/cleared in any
  // order in the UI without the caller having to think about packing.
  compact() {
    const present = this.items.filter((s) => s.present).map((s) => s.itemBytes);
    this.items.forEach((slot, i) => {
      if (i < present.length) slot.itemBytes = present[i];
      else slot.clear();
    });
    this.numItems = present.length;
  }

  // The real game only ever reads slots below numItems (every lookup in
  // newserv's PlayerInventoryT is bounded by `x < num_items`) - anything at
  // or beyond it is inert leftover bytes from earlier gameplay (items moved,
  // removed, or reordered without the trailing bytes being zeroed), not a
  // real item, even when its own present flag is still set. Real save files
  // do carry this: verified against this project's own fixture, where 3 of
  // 4 non-empty characters have stale present-flagged inventory slots past
  // their numItems. Called once at load time (see openGciCharacterFile) so
  // the present-flag-driven UI (every slot's presence decides whether it's
  // shown as an item, and compact() above trusts presence too) can't
  // resurrect this garbage as duplicate/phantom items.
  discardStaleSlotsBeyondCount() {
    for (let i = this.numItems; i < NUM_INVENTORY_ITEMS; i++) {
      this.slot(i).clear();
    }
  }

  toJSON() {
    return { numItems: this.numItems, items: this.items.slice(0, this.numItems).map((s) => s.toJSON()) };
  }
}

export class BankItemSlotView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
    this.data = new ItemDataView(bytes, offset + BANK_ITEM_OFF.data);
  }
  get amount() { return this.buf.u16(this.o + BANK_ITEM_OFF.amount, true); }
  set amount(v) { this.buf.setU16(this.o + BANK_ITEM_OFF.amount, v, true); }
  get present() { return this.buf.u16(this.o + BANK_ITEM_OFF.present, true) !== 0; }
  set present(v) { this.buf.setU16(this.o + BANK_ITEM_OFF.present, v ? 1 : 0, true); }

  clear() {
    this.buf.setBytes(this.o, new Uint8Array(BANK_ITEM_SIZE));
  }

  toJSON() {
    return { present: this.present, amount: this.amount, item: this.data.toJSON() };
  }
}

export class BankView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }
  get numItems() { return this.buf.u32(this.o + BANK_OFF.num_items, true); }
  set numItems(v) { this.buf.setU32(this.o + BANK_OFF.num_items, v, true); }
  get meseta() { return this.buf.u32(this.o + BANK_OFF.meseta, true); }
  set meseta(v) { this.buf.setU32(this.o + BANK_OFF.meseta, v, true); }
  slot(index) {
    if (index < 0 || index >= NUM_BANK_ITEMS) throw new RangeError("bank slot out of range");
    return new BankItemSlotView(this.buf.bytes, this.o + BANK_OFF.items + index * BANK_ITEM_SIZE);
  }
  get items() {
    return Array.from({ length: NUM_BANK_ITEMS }, (_, i) => this.slot(i));
  }

  // See InventoryView.compact() - same idea, applied to the bank's 200 slots.
  compact() {
    const present = this.items.filter((s) => s.present).map((s) => this.buf.bytes_(s.o, BANK_ITEM_SIZE).slice());
    this.buf.bytes.fill(0, this.o + BANK_OFF.items, this.o + BANK_OFF.items + NUM_BANK_ITEMS * BANK_ITEM_SIZE);
    present.forEach((bytes, i) => this.buf.setBytes(this.o + BANK_OFF.items + i * BANK_ITEM_SIZE, bytes));
    this.numItems = present.length;
  }

  // See InventoryView.discardStaleSlotsBeyondCount() - same real-file-observed
  // issue, applied to the bank's 200 slots.
  discardStaleSlotsBeyondCount() {
    for (let i = this.numItems; i < NUM_BANK_ITEMS; i++) {
      this.slot(i).clear();
    }
  }

  toJSON() {
    return { numItems: this.numItems, meseta: this.meseta, items: this.items.slice(0, this.numItems).map((s) => s.toJSON()) };
  }
}

export class GuildCardView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }
  get guildCardNumber() { return this.buf.u32(this.o + GC_OFF.guild_card_number, true); }
  set guildCardNumber(v) { this.buf.setU32(this.o + GC_OFF.guild_card_number, v, true); }
  get name() { return decodeAscii(this.buf.bytes_(this.o + GC_OFF.name, 0x18)); }
  set name(str) { this.buf.setBytes(this.o + GC_OFF.name, encodeAscii(str, 0x18)); }
  get description() { return decodeMarked(this.buf.bytes_(this.o + GC_OFF.description, 0x6c)); }
  set description(str) { this.buf.setBytes(this.o + GC_OFF.description, encodeMessage(str, 0x6c)); }
  get sectionId() { return this.buf.u8(this.o + GC_OFF.section_id); }
  set sectionId(v) { this.buf.setU8(this.o + GC_OFF.section_id, v); }
  get charClass() { return this.buf.u8(this.o + GC_OFF.char_class); }
  set charClass(v) { this.buf.setU8(this.o + GC_OFF.char_class, v); }

  toJSON() {
    return { guildCardNumber: this.guildCardNumber, name: this.name, sectionId: this.sectionId, charClass: this.charClass };
  }
}

export class GcCharacterView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
    this.inventory = new InventoryView(bytes, offset + OFF.inventory);
    this.disp = new DispDataView(bytes, offset + OFF.disp);
    this.bank = new BankView(bytes, offset + OFF.bank);
    this.guildCard = new GuildCardView(bytes, offset + OFF.guild_card);
  }

  get name() { return this.disp.visual.name; }
  set name(v) { this.disp.visual.name = v; }
  get level() { return this.disp.level; }
  set level(v) { this.disp.level = v; }
  get meseta() { return this.disp.meseta; }
  set meseta(v) { this.disp.meseta = v; }

  get playTimeSeconds() { return this.buf.u32(this.o + OFF.play_time_seconds, true); }
  set playTimeSeconds(v) { this.buf.setU32(this.o + OFF.play_time_seconds, v, true); }
  get deathCount() { return this.buf.u32(this.o + OFF.death_count, true); }
  set deathCount(v) { this.buf.setU32(this.o + OFF.death_count, v, true); }
  get creationTimestamp() { return this.buf.u32(this.o + OFF.creation_timestamp, true); }
  set creationTimestamp(v) { this.buf.setU32(this.o + OFF.creation_timestamp, v, true); }
  get flags() { return this.buf.u32(this.o + OFF.flags, true); }
  set flags(v) { this.buf.setU32(this.o + OFF.flags, v, true); }
  get signature() { return this.buf.u32(this.o + OFF.signature, true); }
  get optionFlags() { return this.buf.u32(this.o + OFF.option_flags, true); }
  set optionFlags(v) { this.buf.setU32(this.o + OFF.option_flags, v, true); }
  get saveCount() { return this.buf.u32(this.o + OFF.save_count, true); }
  set saveCount(v) { this.buf.setU32(this.o + OFF.save_count, v, true); }

  get autoReply() { return decodeMarked(this.buf.bytes_(this.o + OFF.auto_reply, 0xac)); }
  set autoReply(str) { this.buf.setBytes(this.o + OFF.auto_reply, encodeMessage(str, 0xac)); }
  get infoBoard() { return decodeMarked(this.buf.bytes_(this.o + OFF.info_board, 0xac)); }
  set infoBoard(str) { this.buf.setBytes(this.o + OFF.info_board, encodeMessage(str, 0xac)); }

  // Displayed technique level: 0 if not learned, else 1-30. Split between the
  // V1 array (up to 15) and the inventory extension bytes (the rest).
  techniqueLevel(index) {
    const v1 = this.disp.techniqueLevelV1(index);
    return v1 === TECHNIQUE_NOT_LEARNED ? 0 : v1 + 1 + this.inventory.slot(index).extensionData1;
  }
  setTechniqueLevel(index, level) {
    if (level < 0 || level > MAX_TECHNIQUE_LEVEL) throw new RangeError("technique level out of range");
    this.disp.setTechniqueLevelV1(index, level === 0 ? TECHNIQUE_NOT_LEARNED : Math.min(level, MAX_V1_TECHNIQUE_LEVEL) - 1);
    this.inventory.slot(index).extensionData1 = Math.max(level - MAX_V1_TECHNIQUE_LEVEL, 0);
  }

  // Sets a material count and moves the stat it raises by the same amount.
  // HP/TP have no saved stat to move.
  setMaterialAndStat(which, count) {
    const delta = (count - this.inventory.material(which)) * STAT_PER_MATERIAL;
    this.inventory.setMaterial(which, count);
    const stat = MATERIAL_STATS[which];
    if (stat) this.disp.stats[stat] = Math.max(0, this.disp.stats[stat] + delta);
  }

  get storyFlags() { return new StoryFlagsView(this.buf, this.o + OFF.quest_flags); }

  questCounter(index) {
    if (index < 0 || index >= 16) throw new RangeError("quest counter index out of range");
    return this.buf.u32(this.o + OFF.quest_counters + index * 4, true);
  }
  setQuestCounter(index, v) {
    this.buf.setU32(this.o + OFF.quest_counters + index * 4, v, true);
  }
  get questCounters() {
    return Array.from({ length: 16 }, (_, i) => this.questCounter(i));
  }

  // Every one of these has a known offset/size (ported directly from
  // newserv's PSOGCCharacterFile::Character, including its own genuinely
  // "unknown_aN" placeholder fields), but no semantic decoder in this
  // project yet - symbol_chats/shortcuts especially are known structures in
  // newserv (SaveFileSymbolChatEntryGC/SaveFileChatShortcutEntryGC) that
  // just haven't been ported here. Exposed as raw hex so nothing in the
  // character struct is silently dropped from the dump.
  get unknownA2Hex() { return this.buf.hex(this.o + OFF.unknown_a2, 0x1c); }
  get unknownA3Hex() { return this.buf.hex(this.o + OFF.unknown_a3, 0x10); }
  get questFlagsHex() { return this.buf.hex(this.o + OFF.quest_flags, 0x200); }
  get symbolChatsHex() { return this.buf.hex(this.o + OFF.symbol_chats, 0x420); }
  get shortcutsHex() { return this.buf.hex(this.o + OFF.shortcuts, 0x690); }
  get battleRecordsHex() { return this.buf.hex(this.o + OFF.battle_records, 0x18); }
  get unknownA4Hex() { return this.buf.hex(this.o + OFF.unknown_a4, 0x4); }
  get challengeRecordsHex() { return this.buf.hex(this.o + OFF.challenge_records, 0x100); }
  get techMenuShortcutsHex() { return this.buf.hex(this.o + OFF.tech_menu_shortcuts, 0x28); }
  get choiceSearchConfigHex() { return this.buf.hex(this.o + OFF.choice_search_config, 0x18); }
  get unknownA6Hex() { return this.buf.hex(this.o + OFF.unknown_a6, 0x10); }
  get offlineBattleRecordsHex() { return this.buf.hex(this.o + OFF.offline_battle_records, 0x18); }
  get unknownA7Hex() { return this.buf.hex(this.o + OFF.unknown_a7, 0x4); }
  get unknownF6Hex() { return this.buf.hex(this.o + OFF.unknown_f6, 0x4); }
  get unknownF7Hex() { return this.buf.hex(this.o + OFF.unknown_f7, 0x4); }
  get unknownF8Hex() { return this.buf.hex(this.o + OFF.unknown_f8, 0x4); }

  get isEmpty() {
    // An all-zero timestamp/signature region is how newserv/the game
    // distinguishes an unused character slot.
    return this.buf.u32(this.o + OFF.signature, true) === 0;
  }

  toJSON() {
    if (this.isEmpty) return { empty: true };
    return {
      name: this.name,
      level: this.level,
      meseta: this.meseta,
      playTimeSeconds: this.playTimeSeconds,
      deathCount: this.deathCount,
      creationTimestamp: this.creationTimestamp,
      signature: this.signature.toString(16),
      flags: this.flags,
      optionFlags: this.optionFlags.toString(16),
      saveCount: this.saveCount,
      guildCard: this.guildCard.toJSON(),
      disp: this.disp.toJSON(),
      inventory: this.inventory.toJSON(),
      bank: this.bank.toJSON(),
      autoReply: this.autoReply,
      infoBoard: this.infoBoard,
      questCounters: this.questCounters,
      unknownA2Hex: this.unknownA2Hex,
      unknownA3Hex: this.unknownA3Hex,
      questFlagsHex: this.questFlagsHex,
      symbolChatsHex: this.symbolChatsHex,
      shortcutsHex: this.shortcutsHex,
      battleRecordsHex: this.battleRecordsHex,
      unknownA4Hex: this.unknownA4Hex,
      challengeRecordsHex: this.challengeRecordsHex,
      techMenuShortcutsHex: this.techMenuShortcutsHex,
      choiceSearchConfigHex: this.choiceSearchConfigHex,
      unknownA6Hex: this.unknownA6Hex,
      offlineBattleRecordsHex: this.offlineBattleRecordsHex,
      unknownA7Hex: this.unknownA7Hex,
      unknownF6Hex: this.unknownF6Hex,
      unknownF7Hex: this.unknownF7Hex,
      unknownF8Hex: this.unknownF8Hex,
    };
  }
}

export class GcCharacterFileView {
  constructor(bytes) {
    if (bytes.length !== CHARACTER_FILE_SIZE) {
      throw new Error(`expected ${CHARACTER_FILE_SIZE} bytes for a GC character file, got ${bytes.length}`);
    }
    this.buf = new BufferView(bytes);
  }

  get checksum() { return this.buf.u32(0, true); }
  set checksum(v) { this.buf.setU32(0, v, true); }

  character(index) {
    if (index < 0 || index >= NUM_CHARACTER_SLOTS) throw new RangeError("character slot out of range");
    return new GcCharacterView(this.buf.bytes, CHARACTERS_OFFSET + index * CHARACTER_SIZE);
  }
  get characters() {
    return Array.from({ length: NUM_CHARACTER_SLOTS }, (_, i) => this.character(i));
  }

  get serialNumber() { return decodeAscii(this.buf.bytes_(0x1152c, 0x10)); }
  set serialNumber(v) { this.buf.setBytes(0x1152c, encodeAscii(v, 0x10)); }
  get accessKey() { return decodeAscii(this.buf.bytes_(0x1153c, 0x10)); }
  set accessKey(v) { this.buf.setBytes(0x1153c, encodeAscii(v, 0x10)); }
  get password() { return decodeAscii(this.buf.bytes_(0x1154c, 0x10)); }
  set password(v) { this.buf.setBytes(0x1154c, encodeAscii(v, 0x10)); }

  toJSON() {
    return {
      serialNumber: this.serialNumber,
      characters: this.characters.map((c) => c.toJSON()),
    };
  }
}
