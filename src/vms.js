import { BufferView } from "./binary.js";
import { decodeMarked } from "./text.js";

// Dreamcast VMU save container (PSOVMSFileHeader in newserv's
// src/SaveFileFormats.hh / src/SaveFileFormats.cc). 0x80-byte header,
// followed by `num_icons` icon frames of 0x200 bytes each, followed by the
// data section (`data_size` bytes).
export const VMS_HEADER_SIZE = 0x80;
const ICON_FRAME_SIZE = 0x200;

export class VmsFile {
  constructor(bytes) {
    if (bytes.length <= VMS_HEADER_SIZE) {
      throw new Error("file is too small to be a .vms save file");
    }
    this.buf = new BufferView(bytes);
  }

  get shortDesc() { return decodeMarked(this.buf.bytes_(0x00, 0x10)); }
  get longDesc() { return decodeMarked(this.buf.bytes_(0x10, 0x20)); }
  get creatorId() { return decodeMarked(this.buf.bytes_(0x30, 0x10)); }
  get numIcons() { return this.buf.u16(0x40, false); }
  get crc() { return this.buf.u16(0x46, false); }
  set crc(v) { this.buf.setU16(0x46, v, false); }
  get dataSize() { return this.buf.u32(0x48, false); }

  get dataOffset() {
    return VMS_HEADER_SIZE + this.numIcons * ICON_FRAME_SIZE;
  }

  get dataSection() {
    const o = this.dataOffset;
    return this.buf.bytes_(o, this.dataSize);
  }

  setDataSection(bytes) {
    if (bytes.length !== this.dataSize) throw new Error("data section size mismatch");
    this.buf.setBytes(this.dataOffset, bytes);
  }

  computeChecksum() {
    // CRC-16/XMODEM (poly 0x1021, init 0) over the header (with the crc
    // field itself treated as zero) followed by the icon + data payload.
    let crc = addCrc16(this.buf.bytes_(0x00, 0x46), 0);
    crc = addCrc16(new Uint8Array([0, 0]), crc);
    const tailStart = 0x48;
    const tailLen = VMS_HEADER_SIZE - tailStart + this.numIcons * ICON_FRAME_SIZE + this.dataSize;
    crc = addCrc16(this.buf.bytes_(tailStart, tailLen), crc);
    return crc;
  }

  get checksumCorrect() {
    return this.computeChecksum() === this.crc;
  }

  recomputeChecksum() {
    this.crc = this.computeChecksum();
  }

  get raw() {
    return this.buf.bytes;
  }
}

function addCrc16(bytes, crc) {
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    crc &= 0xffff;
    for (let bit = 0; bit < 8; bit++) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}
