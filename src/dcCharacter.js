import { BufferView } from "./binary.js";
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
//   0438 (1080) unmapped - likely guild card, chat shortcuts, and (based on
//               a real save containing what looked like a Dreamcast
//               broadband adapter network identifier in this region) some
//               DC-specific network/mail configuration not present in the
//               GC/PC structs at all. Exposed as raw hex pending further
//               reverse-engineering.
const CHECKSUM_SIZE = 4;
const INVENTORY_SIZE = 0x34c;
const DISP_SIZE = 0xd0;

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
OFF.unmapped = OFF.save_count + 4; // 1080

export class DcCharacterView {
  constructor(bytes) {
    this.buf = new BufferView(bytes);
    this.inventory = new InventoryView(bytes, OFF.inventory, false);
    this.disp = new DispDataView(bytes, OFF.disp, false);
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

  // Everything from here to the end of the data section - not yet mapped
  // to named fields (see the file-level comment above).
  get unmappedHex() {
    return this.buf.hex(OFF.unmapped, this.buf.bytes.length - OFF.unmapped);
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
      unmappedHex: this.unmappedHex,
    };
  }
}
