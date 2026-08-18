import { BufferView } from "./binary.js";
import { decodeAscii } from "./text.js";

// Dreamcast VMU flash memory filesystem - a raw 128KB image (256 blocks x
// 512 bytes), distinct from a single extracted .vms file (see src/vms.js).
// Layout confirmed against two independent sources (Marcus Comstedt's VMS/
// VMU documentation at mc.pp.se/dc/vms/flashmem.html, and KallistiOS's
// vmufs.h) and verified empirically against real VMU dumps: every entry it
// finds decodes to a real, recognizable Dreamcast game save, not garbage.
//
// Block 255 is the root block, which points to the FAT and directory
// (rather than assuming their usual block numbers) - it holds their
// location/size, both counted downward from the given block number. The
// directory is a sequence of 32-byte entries (one per file, file type 0x00
// or 0xff meaning an empty/unused slot); the FAT is a 256-entry table of
// 16-bit little-endian block-chain links (0xfffa marks the last block of a
// file's chain).

export const BLOCK_SIZE = 512;
export const ROOT_BLOCK = 255;

const DIR_ENTRY_SIZE = 32;
const DIR_OFF = { file_type: 0, copy_protect: 1, first_block: 2, filename: 4, size_blocks: 0x18, header_offset_blocks: 0x1a };
const ROOT_OFF = { magic: 0, fat_loc: 0x46, fat_size: 0x48, dir_loc: 0x4a, dir_size: 0x4c, icon_shape: 0x4e, user_blocks: 0x50 };

export const VmuFileType = {
  DATA: 0x33,
  GAME: 0xcc,
};

function readBlock(buf, blockNum) {
  return buf.bytes_(blockNum * BLOCK_SIZE, BLOCK_SIZE);
}

export class VmuImage {
  constructor(bytes) {
    if (bytes.length !== 128 * 1024) {
      throw new Error(`expected a 128KB VMU image, got ${bytes.length} bytes`);
    }
    this.buf = new BufferView(bytes);
  }

  get fatLoc() { return this.buf.u16(ROOT_BLOCK * BLOCK_SIZE + ROOT_OFF.fat_loc, false); }
  get fatSize() { return this.buf.u16(ROOT_BLOCK * BLOCK_SIZE + ROOT_OFF.fat_size, false); }
  get dirLoc() { return this.buf.u16(ROOT_BLOCK * BLOCK_SIZE + ROOT_OFF.dir_loc, false); }
  get dirSize() { return this.buf.u16(ROOT_BLOCK * BLOCK_SIZE + ROOT_OFF.dir_size, false); }
  get iconShape() { return this.buf.u16(ROOT_BLOCK * BLOCK_SIZE + ROOT_OFF.icon_shape, false); }
  get userBlocks() { return this.buf.u16(ROOT_BLOCK * BLOCK_SIZE + ROOT_OFF.user_blocks, false); }
  get formatMagicOk() {
    const root = readBlock(this.buf, ROOT_BLOCK);
    return [...root.subarray(0, 16)].every((b) => b === 0x55);
  }

  _fat() {
    const fatSize = this.fatSize;
    const fatLoc = this.fatLoc;
    const entries = [];
    for (let b = 0; b < fatSize; b++) {
      const blockNum = fatLoc - fatSize + 1 + b;
      const block = readBlock(this.buf, blockNum);
      const dv = new DataView(block.buffer, block.byteOffset, block.byteLength);
      for (let i = 0; i < BLOCK_SIZE / 2; i++) {
        entries[b * (BLOCK_SIZE / 2) + i] = dv.getUint16(i * 2, true);
      }
    }
    return entries;
  }

  // Every file entry in the directory (empty/unused slots skipped). Each
  // entry's `extract()` walks its FAT block chain and returns the file's
  // raw bytes - the same bytes a standalone .vms/.VMS extraction would be.
  get files() {
    const dirSize = this.dirSize;
    const dirLoc = this.dirLoc;
    const fat = this._fat();
    const entries = [];
    for (let b = 0; b < dirSize; b++) {
      const blockNum = dirLoc - dirSize + 1 + b;
      const block = readBlock(this.buf, blockNum);
      for (let i = 0; i < BLOCK_SIZE / DIR_ENTRY_SIZE; i++) {
        const eOff = i * DIR_ENTRY_SIZE;
        const dv = new DataView(block.buffer, block.byteOffset + eOff, DIR_ENTRY_SIZE);
        const fileType = dv.getUint8(DIR_OFF.file_type);
        if (fileType === 0x00 || fileType === 0xff) continue; // empty/unused slot
        const filename = decodeAscii(block.subarray(eOff + DIR_OFF.filename, eOff + DIR_OFF.filename + 12));
        const firstBlock = dv.getUint16(DIR_OFF.first_block, true);
        const sizeBlocks = dv.getUint16(DIR_OFF.size_blocks, true);
        entries.push({
          fileType,
          filename,
          copyProtected: dv.getUint8(DIR_OFF.copy_protect) !== 0,
          firstBlock,
          sizeBlocks,
          sizeBytes: sizeBlocks * BLOCK_SIZE,
          headerOffsetBlocks: dv.getUint16(DIR_OFF.header_offset_blocks, true),
          extract: () => this._followChain(fat, firstBlock, sizeBlocks),
        });
      }
    }
    return entries;
  }

  _chainBlockNumbers(fat, firstBlock) {
    const blocks = [];
    let b = firstBlock;
    const seen = new Set();
    while (b !== 0xfffa) {
      if (seen.has(b)) throw new Error(`FAT loop detected at block ${b}`);
      seen.add(b);
      blocks.push(b);
      const next = fat[b];
      if (next === 0xfffa) break;
      if (next === 0xfffc || next === undefined) throw new Error(`FAT chain broken at block ${b} (next=${next})`);
      b = next;
    }
    return blocks;
  }

  _followChain(fat, firstBlock, sizeBlocks) {
    const blockNums = this._chainBlockNumbers(fat, firstBlock);
    const out = new Uint8Array(blockNums.length * BLOCK_SIZE);
    blockNums.forEach((bn, i) => out.set(readBlock(this.buf, bn), i * BLOCK_SIZE));
    return out.subarray(0, sizeBlocks * BLOCK_SIZE);
  }

  // Overwrites an existing file's content in place, following the same FAT
  // chain extract() reads from. The DC character struct this exists for is
  // always a fixed size (confirmed against every real save examined so
  // far), so resizing/reallocating the chain is out of scope - a length
  // mismatch is refused rather than guessed at. Mutates the underlying
  // bytes directly (same contract as VmsFile.setDataSection) - callers who
  // need to keep the original image intact must pass a copy.
  writeFile(filename, newBytes) {
    const entry = this.files.find((f) => f.filename === filename);
    if (!entry) throw new Error(`no file named "${filename}" in this VMU image`);
    if (newBytes.length !== entry.sizeBytes) {
      throw new Error(
        `replacement data is ${newBytes.length} bytes, but "${filename}" is ${entry.sizeBytes} bytes on this VMU - resizing isn't supported`
      );
    }
    const fat = this._fat();
    const blockNums = this._chainBlockNumbers(fat, entry.firstBlock);
    for (let i = 0; i < blockNums.length; i++) {
      this.buf.setBytes(blockNums[i] * BLOCK_SIZE, newBytes.subarray(i * BLOCK_SIZE, (i + 1) * BLOCK_SIZE));
    }
  }

  toJSON() {
    return {
      formatMagicOk: this.formatMagicOk,
      iconShape: this.iconShape,
      userBlocks: this.userBlocks,
      files: this.files.map((f) => ({
        filename: f.filename,
        fileType: f.fileType === VmuFileType.GAME ? "game" : f.fileType === VmuFileType.DATA ? "data" : `unknown(0x${f.fileType.toString(16)})`,
        copyProtected: f.copyProtected,
        sizeBytes: f.sizeBytes,
      })),
    };
  }
}
