import { BufferView } from "./binary.js";

// Mag-specific decode/encode, layered on top of the raw 20-byte ItemData
// block (see itemData.js). This is a faithful port of newserv's
// ItemData::assign_mag_stats / compute_mag_level / mag_photon_blast_for_slot
// / add_mag_photon_blast (src/ItemData.cc) - NOT part of the generic
// data1/data2 hex, which the main editor now treats as read-only, because
// this is one category where the bytes are well-understood enough to expose
// as real controls (DEF/POW/DEX/MIND/synchro/IQ/color/photon blasts).
//
// Two concrete on-disk formats exist depending on which game version wrote
// the save (see newserv's ItemData::decode_for_version/encode_for_version):
// V3 (GC), decoded by MagStatsView below, and V1/V2 (DC/PC), decoded by
// DcMagStatsView further down. This base class holds what's identical
// between them - level, and the photon-blast slot-assignment algorithm -
// expressed in terms of each subclass's own raw flags storage.
class MagStatsBase {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }

  get level() {
    return (
      Math.floor(this.defRaw / 100) +
      Math.floor(this.powRaw / 100) +
      Math.floor(this.dexRaw / 100) +
      Math.floor(this.mindRaw / 100)
    );
  }

  // Recomputes and writes the derived total-level byte (data1[2]) from the
  // current DEF/POW/DEX/MIND, mirroring assign_mag_stats. Call after
  // changing any of the four stats.
  syncLevelByte() {
    this.buf.setU8(this.o + 2, Math.min(this.level, 200));
  }

  // Returns [center, right, left], each a photon-blast number 0-5 or null.
  get photonBlasts() {
    const pbNums = this.buf.u8(this.o + 3);
    const flags = this._flags();
    const center = flags & 1 ? pbNums & 0x07 : null;
    const right = flags & 2 ? (pbNums & 0x38) >> 3 : null;
    let left = null;
    if (flags & 4) {
      const used = new Array(6).fill(false);
      used[pbNums & 0x07] = true;
      used[(pbNums & 0x38) >> 3] = true;
      let leftIndex = (pbNums & 0xc0) >> 6;
      for (let z = 0; z < 6; z++) {
        if (!used[z]) {
          if (leftIndex === 0) {
            left = z;
            break;
          }
          leftIndex--;
        }
      }
    }
    return [center, right, left];
  }

  // Sets the three photon-blast slots at once. Slots are filled in a fixed
  // center -> right -> left order (matching how the game itself assigns
  // them via repeated add_mag_photon_blast calls), so `right` must be null
  // whenever `center` is null, and `left` must be null whenever `right` is
  // null - the on-disk format has no representation for "left only".
  setPhotonBlasts(center, right, left) {
    if (center === null && (right !== null || left !== null)) {
      throw new Error("cannot set a photon blast slot without filling center first");
    }
    if (right === null && left !== null) {
      throw new Error("cannot set the left photon blast slot without filling right first");
    }
    const chosen = [center, right, left].filter((v) => v !== null);
    if (new Set(chosen).size !== chosen.length) {
      throw new Error("a mag cannot have the same photon blast in two slots");
    }

    const bits02 = center ?? 0;
    const bits35 = right ?? 0;
    let pbNums = (bits02 & 0x07) | ((bits35 & 0x07) << 3);
    let flags = (center !== null ? 1 : 0) | (right !== null ? 2 : 0);

    if (left !== null) {
      const used = new Array(6).fill(false);
      used[bits02] = true;
      used[bits35] = true;
      let count = 0;
      for (let z = 0; z < left; z++) {
        if (!used[z]) count++;
      }
      pbNums |= (count & 0x03) << 6;
      flags |= 4;
    }

    this.buf.setU8(this.o + 3, pbNums);
    this._setFlags(flags);
  }

  toJSON() {
    return {
      def: this.defRaw / 100,
      pow: this.powRaw / 100,
      dex: this.dexRaw / 100,
      mind: this.mindRaw / 100,
      level: this.level,
      synchro: this.synchro,
      iq: this.iq,
      color: this.color,
      photonBlasts: this.photonBlasts,
    };
  }
}

// V3 (GC) layout, relative to the start of the 20-byte ItemData block:
//   data1[2]      total level (derived: floor(def/100)+floor(pow/100)+
//                 floor(dex/100)+floor(mind/100); recomputed on write, not
//                 independently editable)
//   data1[3]      packed photon-blast slot numbers (3 bits each for
//                 center/right, 2 bits for a "left" index - see below)
//   data1[4..5]   DEF, little-endian u16, always even (bit 0 unused)
//   data1[6..7]   POW, little-endian u16, always even
//   data1[8..9]   DEX, little-endian u16, always even
//   data1[10..11] MIND, little-endian u16, always even
//   data2[0]      synchro (%)
//   data2[1]      IQ
//   data2[2]      photon-blast presence flags (bit0=center, bit1=right,
//                 bit2=left)
//   data2[3]      color index
//
// DEF/POW/DEX/MIND are stored as the displayed value * 100 (e.g. a 45.5 stat
// is raw 4550); getters/setters here work in the *100 raw units, since
// that's what fits in the underlying integer set cleanly. The UI layer is
// expected to divide/multiply by 100 for display.
export class MagStatsView extends MagStatsBase {
  get defRaw() { return this.buf.u16(this.o + 4, false); }
  set defRaw(v) { this.buf.setU16(this.o + 4, v & 0x7ffe, false); }
  get powRaw() { return this.buf.u16(this.o + 6, false); }
  set powRaw(v) { this.buf.setU16(this.o + 6, v & 0x7ffe, false); }
  get dexRaw() { return this.buf.u16(this.o + 8, false); }
  set dexRaw(v) { this.buf.setU16(this.o + 8, v & 0x7ffe, false); }
  get mindRaw() { return this.buf.u16(this.o + 10, false); }
  set mindRaw(v) { this.buf.setU16(this.o + 10, v & 0x7ffe, false); }

  get synchro() { return this.buf.u8(this.o + 16); }
  set synchro(v) { this.buf.setU8(this.o + 16, v); }
  get iq() { return this.buf.u8(this.o + 17); }
  set iq(v) { this.buf.setU8(this.o + 17, v); }
  get color() { return this.buf.u8(this.o + 19); }
  set color(v) { this.buf.setU8(this.o + 19, v); }

  _flags() { return this.buf.u8(this.o + 18); }
  // The other bits aren't about photon blasts (0x40 is gift-wrapped).
  _setFlags(v) { this.buf.setU8(this.o + 18, (this._flags() & ~7) | v); }
}

// V1/V2 (DC/PC) packs the same eight logical fields (DEF/POW/DEX/MIND/
// synchro/IQ/photon-blast flags/color) into fewer bytes than V3 does -
// DEF/POW/DEX/MIND lose one or two bits each to make room for the
// photon-blast presence flags and color index, which V3 stores as their own
// dedicated bytes instead. Ported from newserv's
// ItemData::decode_for_version/encode_for_version (src/ItemData.cc, the
// V1/V2 mag branch) and verified against a real DC save: a mag whose raw
// DEF/POW/DEX/MIND only summed to its own stored level byte (200) once this
// packing was accounted for - read as plain V3-style fields (MagStatsView
// above), the same mag worked out to level 855.
//
// Layout, relative to the start of the 20-byte ItemData block:
//   data1[2]      total level (same meaning as V3)
//   data1[3]      packed photon-blast slot numbers (same meaning as V3)
//   data1[4..5]   DEF*100, little-endian u16 - bit15 is the "right"
//                 photon-blast-present flag, bit0 is color bit 0
//   data1[6..7]   POW*100, little-endian u16 - bit15 is the "left"
//                 photon-blast-present flag, bit0 is color bit 1
//   data1[8..9]   DEX*100, little-endian u16 - bit0 is color bit 2
//   data1[10..11] MIND*100, little-endian u16 - bit0 is color bit 3
//   data2[0]      IQ
//   data2[2]      synchro (%)
//   data2[3]      bit7 is the "center" photon-blast-present flag
// (DC/PC has no dedicated color byte - it's assembled from one low bit
// stolen from each of the four stat words above, so a DC/PC mag can only be
// one of 16 colors, versus GC's larger palette.)
export class DcMagStatsView extends MagStatsBase {
  get defRaw() { return this.buf.u16(this.o + 4, false) & 0x7ffe; }
  set defRaw(v) {
    const preserved = this.buf.u16(this.o + 4, false) & 0x8001;
    this.buf.setU16(this.o + 4, (v & 0x7ffe) | preserved, false);
  }
  get powRaw() { return this.buf.u16(this.o + 6, false) & 0x7ffe; }
  set powRaw(v) {
    const preserved = this.buf.u16(this.o + 6, false) & 0x8001;
    this.buf.setU16(this.o + 6, (v & 0x7ffe) | preserved, false);
  }
  get dexRaw() { return this.buf.u16(this.o + 8, false) & 0xfffe; }
  set dexRaw(v) {
    const preserved = this.buf.u16(this.o + 8, false) & 0x0001;
    this.buf.setU16(this.o + 8, (v & 0xfffe) | preserved, false);
  }
  get mindRaw() { return this.buf.u16(this.o + 10, false) & 0xfffe; }
  set mindRaw(v) {
    const preserved = this.buf.u16(this.o + 10, false) & 0x0001;
    this.buf.setU16(this.o + 10, (v & 0xfffe) | preserved, false);
  }

  get synchro() { return this.buf.u8(this.o + 18); }
  set synchro(v) { this.buf.setU8(this.o + 18, v); }
  get iq() { return this.buf.u8(this.o + 16); }
  set iq(v) { this.buf.setU8(this.o + 16, v); }

  get color() {
    return (
      (this.buf.u16(this.o + 4, false) & 1) |
      ((this.buf.u16(this.o + 6, false) & 1) << 1) |
      ((this.buf.u16(this.o + 8, false) & 1) << 2) |
      ((this.buf.u16(this.o + 10, false) & 1) << 3)
    );
  }
  set color(v) {
    this._setLowBit(this.o + 4, v & 1);
    this._setLowBit(this.o + 6, (v >> 1) & 1);
    this._setLowBit(this.o + 8, (v >> 2) & 1);
    this._setLowBit(this.o + 10, (v >> 3) & 1);
  }
  _setLowBit(byteOffset, bit) {
    const word = this.buf.u16(byteOffset, false) & 0xfffe;
    this.buf.setU16(byteOffset, word | (bit & 1), false);
  }

  _flags() {
    return ((this.buf.u8(this.o + 19) >> 7) & 1) | ((this.buf.u16(this.o + 4, false) >> 14) & 2) | ((this.buf.u16(this.o + 6, false) >> 13) & 4);
  }
  _setFlags(flags) {
    const defWord = this.buf.u16(this.o + 4, false) & 0x7fff;
    this.buf.setU16(this.o + 4, defWord | ((flags << 14) & 0x8000), false);
    const powWord = this.buf.u16(this.o + 6, false) & 0x7fff;
    this.buf.setU16(this.o + 6, powWord | ((flags << 13) & 0x8000), false);
    const byte19 = this.buf.u8(this.o + 19) & 0x7f;
    this.buf.setU8(this.o + 19, byte19 | ((flags & 1) << 7));
  }
}
