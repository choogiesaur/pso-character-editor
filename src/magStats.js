import { BufferView } from "./binary.js";

// Mag-specific decode/encode, layered on top of the raw 20-byte ItemData
// block (see itemData.js). This is a faithful port of newserv's
// ItemData::assign_mag_stats / compute_mag_level / mag_photon_blast_for_slot
// / add_mag_photon_blast (src/ItemData.cc) - NOT part of the generic
// data1/data2 hex, which the main editor now treats as read-only, because
// this is one category where the bytes are well-understood enough to expose
// as real controls (DEF/POW/DEX/MIND/synchro/IQ/color/photon blasts).
//
// Layout, relative to the start of the 20-byte ItemData block:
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
export class MagStatsView {
  constructor(bytes, offset) {
    this.buf = new BufferView(bytes);
    this.o = offset;
  }

  get defRaw() { return this.buf.u16(this.o + 4, false); }
  set defRaw(v) { this.buf.setU16(this.o + 4, v & 0x7ffe, false); }
  get powRaw() { return this.buf.u16(this.o + 6, false); }
  set powRaw(v) { this.buf.setU16(this.o + 6, v & 0x7ffe, false); }
  get dexRaw() { return this.buf.u16(this.o + 8, false); }
  set dexRaw(v) { this.buf.setU16(this.o + 8, v & 0x7ffe, false); }
  get mindRaw() { return this.buf.u16(this.o + 10, false); }
  set mindRaw(v) { this.buf.setU16(this.o + 10, v & 0x7ffe, false); }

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

  get synchro() { return this.buf.u8(this.o + 16); }
  set synchro(v) { this.buf.setU8(this.o + 16, v); }
  get iq() { return this.buf.u8(this.o + 17); }
  set iq(v) { this.buf.setU8(this.o + 17, v); }
  get color() { return this.buf.u8(this.o + 19); }
  set color(v) { this.buf.setU8(this.o + 19, v); }

  // Returns [center, right, left], each a photon-blast number 0-5 or null.
  get photonBlasts() {
    const pbNums = this.buf.u8(this.o + 3);
    const flags = this.buf.u8(this.o + 18);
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
    this.buf.setU8(this.o + 18, flags);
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
