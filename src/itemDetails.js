import { BufferView } from "./binary.js";

// Category-specific item instance data (grind, percentages, custom names,
// bonuses, stack counts), layered on top of the raw 20-byte ItemData block
// (see itemData.js). Ported from newserv's src/ItemNameIndex.cc
// (describe_item) and src/ItemData.cc, and cross-checked against real save
// data: the S-rank name decode below was verified against an actual
// player's custom weapon from a real save file.

// index 0 = no special. Source: name_for_weapon_special in ItemNameIndex.cc.
export const WEAPON_SPECIAL_NAMES = [
  null, "Draw", "Drain", "Fill", "Gush", "Heart", "Mind", "Soul", "Geist",
  "Master's", "Lord's", "King's", "Charge", "Spirit", "Berserk", "Ice",
  "Frost", "Freeze", "Blizzard", "Bind", "Hold", "Seize", "Arrest", "Heat",
  "Fire", "Flame", "Burning", "Shock", "Thunder", "Storm", "Tempest", "Dim",
  "Shadow", "Dark", "Hell", "Panic", "Riot", "Havoc", "Chaos", "Devil's",
  "Demon's",
];

// WEAPON_SPECIAL_NAMES grouped by attack type for the picker dropdown,
// groups ordered alphabetically by label and each group's own names ordered
// weakest -> strongest (matching the tiering the game itself uses - this is
// also already WEAPON_SPECIAL_NAMES' own index order within each group, so
// these are just that array's 40 entries partitioned and relabeled, not a
// separate data source).
export const WEAPON_SPECIAL_GROUPS = [
  { label: "Confuse", names: ["Panic", "Riot", "Havoc", "Chaos"] },
  { label: "EXP steal", names: ["Master's", "Lord's", "King's"] },
  { label: "Fire", names: ["Heat", "Fire", "Flame", "Burning"] },
  { label: "Freeze", names: ["Ice", "Frost", "Freeze", "Blizzard"] },
  { label: "HP cut", names: ["Devil's", "Demon's"] },
  { label: "HP drain", names: ["Draw", "Drain", "Fill", "Gush"] },
  { label: "Instant kill", names: ["Dim", "Shadow", "Dark", "Hell"] },
  { label: "Lightning", names: ["Shock", "Thunder", "Storm", "Tempest"] },
  { label: "Paralysis", names: ["Bind", "Hold", "Seize", "Arrest"] },
  { label: "Sacrificial", names: ["Charge", "Spirit", "Berserk"] },
  { label: "TP drain", names: ["Heart", "Mind", "Soul", "Geist"] },
];

// index 0 = no special. Source: name_for_s_rank_special in ItemNameIndex.cc.
export const S_RANK_SPECIAL_NAMES = [
  null, "Jellen", "Zalure", "HP-Revival", "TP-Revival", "Burning", "Tempest",
  "Blizzard", "Arrest", "Chaos", "Hell", "Spirit", "Berserk", "Demon's",
  "Gush", "Geist", "King's",
];

// index 0 = string terminator (blank). Source: s_rank_name_characters.
const S_RANK_NAME_CHARS = "\0ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_";

const PERCENTAGE_KEYS = ["native", "aBeast", "machine", "dark", "hit"];

function bswap16(v) {
  return ((v & 0xff) << 8) | ((v >> 8) & 0xff);
}

// data1[0]==0 (weapon) with data1[1] in one of two special ranges marks an
// S-rank weapon - see newserv's ItemData::is_s_rank_weapon(). For these,
// data1[2] is a special-ID lookup (see S_RANK_SPECIAL_NAMES) rather than a
// distinct item variant, which is why the raw item-name table has one entry
// per special ID (17, matching S_RANK_SPECIAL_NAMES.length) all sharing the
// same base weapon name - callers that walk that name table (the item
// picker) need this to deduplicate those into a single entry.
export function isSRankWeaponType(category, type) {
  return category === 0x00 && ((type > 0x6f && type < 0x89) || (type > 0xa4 && type < 0xaa));
}

// SEALED J-SWORD counts its wielder's kills, and using it at 23,000 turns it
// into TSUMIKIRI J-SWORD. The game marks a counting item by setting the top bit
// of data1[10] and keeps the count in the other 15 bits of data1[10..11], where
// the third percentage would be. Without the mark it never counts.
export const UNSEAL_KILLS = 23000;
export const MAX_KILL_COUNT = 0x7fff;

export class WeaponDetailsView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }

  // S-rank weapons use data1[2] as a special-ID lookup and data1[6..12] as a
  // packed custom name, instead of the tier byte + percentage bonuses that
  // position holds for ordinary weapons - see ItemData::is_s_rank_weapon.
  get isSRank() {
    return isSRankWeaponType(this.buf.u8(this.o), this.buf.u8(this.o + 1));
  }

  get grind() {
    return this.buf.u8(this.o + 3);
  }
  set grind(v) {
    this.buf.setU8(this.o + 3, v);
  }

  get isUnidentified() {
    return !this.isSRank && (this.buf.u8(this.o + 4) & 0x80) !== 0;
  }
  set isUnidentified(v) {
    if (this.isSRank) return;
    const cur = this.buf.u8(this.o + 4);
    this.buf.setU8(this.o + 4, v ? cur | 0x80 : cur & ~0x80);
  }

  get specialId() {
    return this.buf.u8(this.o + 4) & 0x3f;
  }
  set specialId(v) {
    const cur = this.buf.u8(this.o + 4);
    this.buf.setU8(this.o + 4, (cur & 0xc0) | (v & 0x3f));
  }
  get specialName() {
    return WEAPON_SPECIAL_NAMES[this.specialId] ?? null;
  }

  get sRankSpecialId() {
    return this.buf.u8(this.o + 2);
  }
  set sRankSpecialId(v) {
    this.buf.setU8(this.o + 2, v);
  }
  get sRankSpecialName() {
    return S_RANK_SPECIAL_NAMES[this.sRankSpecialId] ?? null;
  }

  // Up to 3 of {native, aBeast, machine, dark, hit} can be set at once (each
  // -128..127); anything beyond that doesn't fit in the format. On a weapon
  // that counts kills, only the first 2 are percentages (see killCount).
  get percentages() {
    const result = { native: 0, aBeast: 0, machine: 0, dark: 0, hit: 0 };
    for (let i = 0; i < this._percentageSlots; i++) {
      const which = this.buf.u8(this.o + 6 + i * 2);
      const value = this.buf.i8(this.o + 7 + i * 2);
      if (which === 0) continue;
      if (which >= 1 && which <= 5) {
        result[PERCENTAGE_KEYS[which - 1]] = value;
      }
    }
    return result;
  }

  get _percentageSlots() {
    return this.killCount === null ? 3 : 2;
  }

  get isSealedJSword() {
    return this.buf.u8(this.o) === 0x00 && this.buf.u8(this.o + 1) === 0x33;
  }

  // null if this weapon doesn't count kills.
  get killCount() {
    const v = this.buf.u16(this.o + 10, true);
    return !this.isSRank && v & 0x8000 ? v & 0x7fff : null;
  }
  // Setting a count also makes the weapon count from then on. It takes the
  // place of any third percentage.
  set killCount(v) {
    if (this.isSRank) return;
    this.buf.setU16(this.o + 10, 0x8000 | Math.max(0, Math.min(MAX_KILL_COUNT, Math.trunc(v) || 0)), true);
  }

  setPercentages({ native = 0, aBeast = 0, machine = 0, dark = 0, hit = 0 }) {
    const values = { native, aBeast, machine, dark, hit };
    // Leave the game's own order alone unless something changed.
    const current = this.percentages;
    if (PERCENTAGE_KEYS.every((k) => values[k] === current[k])) return;
    const entries = PERCENTAGE_KEYS.map((k, i) => [i + 1, values[k]]).filter(([, v]) => v !== 0);
    const slots = this._percentageSlots;
    if (entries.length > slots) {
      throw new Error(`${slots === 3 ? "a weapon" : "a weapon that counts kills"} can only have up to ${slots} percentage bonuses set at once`);
    }
    for (let i = 0; i < slots; i++) {
      const [which, value] = entries[i] ?? [0, 0];
      this.buf.setU8(this.o + 6 + i * 2, which);
      this.buf.setI8(this.o + 7 + i * 2, value);
    }
  }

  get customName() {
    const b = this.buf.bytes_(this.o + 6, 6);
    const w3 = b[0] | (b[1] << 8);
    const w4 = b[2] | (b[3] << 8);
    const w5 = b[4] | (b[5] << 8);
    const be3 = bswap16(w3);
    const be4 = bswap16(w4);
    const be5 = bswap16(w5);
    const idx = [
      (be3 >> 5) & 0x1f,
      be3 & 0x1f,
      (be4 >> 10) & 0x1f,
      (be4 >> 5) & 0x1f,
      be4 & 0x1f,
      (be5 >> 10) & 0x1f,
      (be5 >> 5) & 0x1f,
      be5 & 0x1f,
    ];
    let name = "";
    for (const i of idx) {
      const ch = S_RANK_NAME_CHARS[i];
      if (ch === "\0") break;
      name += ch;
    }
    return name;
  }

  set customName(name) {
    if (name.toUpperCase() === this.customName) return;
    const idx = new Array(8).fill(0);
    const upper = name.toUpperCase().slice(0, 8);
    for (let i = 0; i < upper.length; i++) {
      const pos = S_RANK_NAME_CHARS.indexOf(upper[i]);
      idx[i] = pos > 0 ? pos : 0;
    }
    const be3 = ((idx[0] & 0x1f) << 5) | (idx[1] & 0x1f);
    const be4 = ((idx[2] & 0x1f) << 10) | ((idx[3] & 0x1f) << 5) | (idx[4] & 0x1f);
    const be5 = ((idx[5] & 0x1f) << 10) | ((idx[6] & 0x1f) << 5) | (idx[7] & 0x1f);
    // The bits above the letters: the game always sets the top one of each pair,
    // and puts a marker letter in the first, "A" on a new weapon.
    const isBlank = this.buf.bytes_(this.o + 6, 6).every((b) => b === 0);
    const [top3, top4, top5] = isBlank ? [0x8400, 0x8000, 0x8000] : [0xfc00, 0x8000, 0x8000].map((mask, i) => this.buf.u16(this.o + 6 + i * 2, true) & mask);
    const w3 = bswap16(be3 | top3);
    const w4 = bswap16(be4 | top4);
    const w5 = bswap16(be5 | top5);
    this.buf.setBytes(this.o + 6, [w3 & 0xff, (w3 >> 8) & 0xff, w4 & 0xff, (w4 >> 8) & 0xff, w5 & 0xff, (w5 >> 8) & 0xff]);
  }

  static get validNameChars() {
    return S_RANK_NAME_CHARS.slice(1);
  }
}

// Covers both armor (data1[1]==1) and shields (data1[1]==2): identical
// layout, except shields don't use the slot-count byte.
export class ArmorOrShieldDetailsView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }

  get isShield() {
    return this.buf.u8(this.o + 1) === 2;
  }

  get slots() {
    return this.buf.u8(this.o + 5);
  }
  set slots(v) {
    this.buf.setU8(this.o + 5, v);
  }

  get defenseBonus() {
    return this.buf.i16(this.o + 6, false);
  }
  set defenseBonus(v) {
    this.buf.setI16(this.o + 6, v, false);
  }

  get evasionBonus() {
    return this.buf.i16(this.o + 8, false);
  }
  set evasionBonus(v) {
    this.buf.setI16(this.o + 8, v, false);
  }
}

export class UnitDetailsView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }

  get modifier() {
    return this.buf.i16(this.o + 6, false);
  }
  set modifier(v) {
    this.buf.setI16(this.o + 6, v, false);
  }

  // Which of the character's 4 unit slots an equipped unit is in; 0 otherwise.
  // The game writes the whole byte, which on a gift-wrapped unit holds the
  // wrapping instead (see ItemDataView.isWrapped).
  get equippedSlotIndex() {
    return this.buf.u8(this.o + 4);
  }
  set equippedSlotIndex(v) {
    this.buf.setU8(this.o + 4, v);
  }
}

// Max in-inventory/bank stack size per tool subtype (data1[1]) on GameCube -
// newserv's ItemData::StackLimits::DEFAULT_TOOL_LIMITS_V3_V4. Different tool
// types cap differently: most consumables (Monomate, Antidote, ...) stack to
// 10, one-per-slot items (tech disks, Scape Dolls, materials, ...) cap at 1,
// and Photon Drops uniquely cap at 99. A data1[1] beyond this table's range
// clamps to the last entry, matching newserv's StackLimits::get().
export const TOOL_MAX_STACK_SIZES = [10, 10, 1, 10, 10, 10, 10, 10, 10, 1, 1, 1, 1, 1, 1, 1, 99, 1];

export function maxToolStackSize(toolType) {
  return TOOL_MAX_STACK_SIZES[Math.min(toolType, TOOL_MAX_STACK_SIZES.length - 1)];
}

export class ToolDetailsView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }

  get stackCount() {
    return this.buf.u8(this.o + 5);
  }
  set stackCount(v) {
    this.buf.setU8(this.o + 5, v);
  }
}

// Tech disks (category 0x03, subtype 0x02 - see ItemDataView.isTechDisk) use
// a different byte layout from ordinary tools: the raw name table has just
// one generic "<TECH-DISK>" row for all of them (no per-technique entries),
// so which technique/level a given disk actually is lives entirely in its
// instance data instead. Source: newserv's StaticGameData.cc
// (tech_id_to_name) and ItemNameIndex.cc's describe_item.
export const TECHNIQUE_NAMES = [
  "Foie", "Gifoie", "Rafoie",
  "Barta", "Gibarta", "Rabarta",
  "Zonde", "Gizonde", "Razonde",
  "Grants", "Deband", "Jellen", "Zalure", "Shifta",
  "Ryuker", "Resta", "Anti", "Reverser", "Megid",
];

export class TechDiskDetailsView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }

  get technique() {
    return this.buf.u8(this.o + 4);
  }
  set technique(v) {
    this.buf.setU8(this.o + 4, v);
  }
  get techniqueName() {
    return TECHNIQUE_NAMES[this.technique] ?? null;
  }

  // Stored 0-indexed (0 = level 1); shown 1-indexed to match the in-game
  // display newserv's describe_item produces.
  get level() {
    return this.buf.u8(this.o + 2) + 1;
  }
  set level(v) {
    this.buf.setU8(this.o + 2, Math.max(0, v - 1));
  }
}

// Ryuker and Reverser aren't really levelable in solo play, so the real
// client hides "Lv.1" for those two specifically (any other technique, or
// either of these at a level other than 1, still shows the level normally) -
// matches describe_item's own special case exactly.
export function techDiskDescription(techDisk) {
  const name = techDisk.techniqueName ?? `Unknown technique (${techDisk.technique})`;
  const hideLevel = techDisk.level === 1 && (techDisk.technique === 14 || techDisk.technique === 17);
  return hideLevel ? name : `${name} Lv.${techDisk.level}`;
}
