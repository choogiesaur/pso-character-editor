import { BufferView } from "./binary.js";
import { isSRankWeaponType, maxToolStackSize } from "./itemDetails.js";

// ItemData (0x14 bytes): a 20-byte item record shared by inventory and bank
// slots on every platform. `id` is always stored little-endian regardless of
// the container's overall endianness; `data1`/`data2` are raw byte blocks
// whose interpretation depends on item category (weapon/armor/unit/mag/tool/
// meseta) - see newserv's src/ItemData.hh for the full decode table. This
// editor exposes them as raw hex plus a couple of generically-safe fields
// (meseta amount, equip flag lives one level up in the inventory slot).
export const ITEM_DATA_SIZE = 0x14;

export class ItemDataView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }

  get data1Hex() {
    return this.buf.hex(this.o, 12);
  }
  set data1Hex(hex) {
    this.buf.setHex(this.o, 12, hex);
  }

  get id() {
    return this.buf.u32(this.o + 12, false);
  }
  set id(v) {
    this.buf.setU32(this.o + 12, v, false);
  }

  get data2Hex() {
    return this.buf.hex(this.o + 16, 4);
  }
  set data2Hex(hex) {
    this.buf.setHex(this.o + 16, 4, hex);
  }

  get category() {
    return this.buf.u8(this.o);
  }

  // data1[1]: the sub-type within a category (weapon kind, or 01/02/03 for
  // armor/shield/unit within category 0x01).
  get type() {
    return this.buf.u8(this.o + 1);
  }

  // data1[0] == 0, with data1[1] in one of two special ranges, marks an
  // "S-rank" weapon (a custom-named, player-rolled-stats weapon) - see
  // newserv's ItemData::is_s_rank_weapon().
  get isSRankWeapon() {
    return isSRankWeaponType(this.category, this.buf.u8(this.o + 1));
  }

  // Where the gift-wrapped flag (0x40) is, or null if this kind of item can't be
  // wrapped. From the game's TItemData::is_wrapped(). Mags differ on Dreamcast,
  // whose layout has no known place for it.
  get _wrapByte() {
    if (this.category === 0x00 || this.category === 0x01) return 4;
    if (this.category === 0x02) return 18;
    if (this.category === 0x03 && maxToolStackSize(this.type) <= 1) return 3;
    return null;
  }
  get canBeWrapped() {
    return this._wrapByte !== null;
  }
  get isWrapped() {
    return this.canBeWrapped && (this.buf.u8(this.o + this._wrapByte) & 0x40) !== 0;
  }
  set isWrapped(v) {
    if (!this.canBeWrapped || v === this.isWrapped) return;
    const at = this.o + this._wrapByte;
    if (v) {
      this.buf.setU8(at, this.buf.u8(at) | 0x40);
      return;
    }
    this.buf.setU8(at, this.buf.u8(at) & ~0x40);
    // The box color goes too. It's in the low 4 bits of this byte, or of the
    // next one for weapons; mags have none.
    const colorAt = this.category === 0x00 ? at + 1 : this.category === 0x02 ? null : at;
    if (colorAt !== null) this.buf.setU8(colorAt, this.buf.u8(colorAt) & 0xf0);
  }

  get isTechDisk() {
    return this.category === 0x03 && this.buf.u8(this.o + 1) === 0x02;
  }

  // The bytes that identify an item's "kind" independent of its
  // instance-specific data (grind, percentages, mag level, mag stats,
  // etc.) - this is what newserv's item name tables key on. This mirrors
  // newserv's ItemData::primary_identifier() (src/ItemData.cc), which is
  // NOT simply "the first 3 bytes of data1" for every category:
  //  - meseta: category only, the rest of data1 is ignored
  //  - mag: category + type (data1[1]); data1[2] is the mag's *level*, not
  //    part of its identity, so including it would only ever match a
  //    freshly-caught level-0 mag and misreport every other mag as unknown
  //  - S-rank weapon: category + type (data1[1]); data1[2] holds something
  //    else for these
  //  - tech disk: category + subtype only (the technique and level live in
  //    data1[4]/data1[2] but aren't distinguished in the name table, which
  //    just has one generic "<TECH-DISK>" entry)
  //  - everything else (weapon/armor/shield/unit/tool): category + type +
  //    subtype (data1[0..2])
  get primaryIdentifierHex() {
    if (this.isMeseta) return "040000";
    if (this.category === 0x02 || this.isSRankWeapon || this.isTechDisk) {
      return this.buf.hex(this.o, 2).toUpperCase() + "00";
    }
    return this.buf.hex(this.o, 3).toUpperCase();
  }

  // Resets this slot to a fresh, unmodified item of the given kind: zeroes
  // data1/data2 (clearing any grind/percentages/mag-stats from whatever was
  // there before) and sets the 3-byte identifier. `id` is left untouched.
  setItemByPrimaryIdentifier(hex) {
    this.buf.setHex(this.o, 12, "000000000000000000000000");
    this.buf.setHex(this.o + 16, 4, "00000000");
    this.buf.setHex(this.o, 3, hex);
  }

  get isMeseta() {
    return this.category === 0x04;
  }

  get meseta() {
    return this.isMeseta ? this.buf.u32(this.o + 16, false) : null;
  }
  set meseta(v) {
    if (!this.isMeseta) throw new Error("not a meseta item");
    this.buf.setU32(this.o + 16, v, false);
  }

  toJSON() {
    return {
      data1: this.data1Hex,
      primaryIdentifier: this.primaryIdentifierHex,
      id: this.id,
      data2: this.data2Hex,
      meseta: this.meseta,
    };
  }
}
