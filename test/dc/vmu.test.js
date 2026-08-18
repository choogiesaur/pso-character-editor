import { test } from "node:test";
import assert from "node:assert/strict";
import { BufferView } from "../../src/binary.js";
import { VmuImage, BLOCK_SIZE, ROOT_BLOCK, VmuFileType } from "../../src/vmu.js";

// Hand-builds a minimal but structurally valid 128KB VMU image with one
// small file, rather than depending on a real dump (which would be
// personal save data). Exercises the same root block -> FAT -> directory ->
// block-chain path a real image goes through.
function buildTestVmu({ filename, fileType = VmuFileType.DATA, contentBlocks }) {
  const bytes = new Uint8Array(128 * 1024);
  const buf = new BufferView(bytes);

  const fatLoc = 254, fatSize = 1, dirLoc = 253, dirSize = 13;
  const rootOff = ROOT_BLOCK * BLOCK_SIZE;
  buf.setBytes(rootOff, new Uint8Array(16).fill(0x55));
  buf.setU16(rootOff + 0x46, fatLoc, false);
  buf.setU16(rootOff + 0x48, fatSize, false);
  buf.setU16(rootOff + 0x4a, dirLoc, false);
  buf.setU16(rootOff + 0x4c, dirSize, false);
  buf.setU16(rootOff + 0x4e, 4, false);
  buf.setU16(rootOff + 0x50, 200, false);

  // Put the file's blocks at 0..contentBlocks.length-1, chained via the FAT.
  const fatOff = fatLoc * BLOCK_SIZE;
  for (let i = 0; i < contentBlocks.length; i++) {
    buf.setBytes((i) * BLOCK_SIZE, contentBlocks[i]);
    const next = i === contentBlocks.length - 1 ? 0xfffa : i + 1;
    buf.setU16(fatOff + i * 2, next, false);
  }

  // One directory entry, in the first directory block.
  const dirBlockNum = dirLoc - dirSize + 1;
  const dirOff = dirBlockNum * BLOCK_SIZE;
  buf.setU8 ? null : null; // (no-op; keeps this block self-contained if setU8 isn't exported)
  bytes[dirOff + 0] = fileType;
  bytes[dirOff + 1] = 0x00; // not copy-protected
  buf.setU16(dirOff + 2, 0, false); // first block
  const nameBytes = new TextEncoder().encode(filename.padEnd(12, "\0").slice(0, 12));
  buf.setBytes(dirOff + 4, nameBytes);
  buf.setU16(dirOff + 0x18, contentBlocks.length, false);
  buf.setU16(dirOff + 0x1a, 0, false);

  return bytes;
}

test("VmuImage parses a hand-built image and finds its one file", () => {
  const content = [new Uint8Array(BLOCK_SIZE).fill(0xab), new Uint8Array(BLOCK_SIZE).fill(0xcd)];
  const bytes = buildTestVmu({ filename: "TESTFILE.BIN", contentBlocks: content });
  const vmu = new VmuImage(bytes);

  assert.equal(vmu.formatMagicOk, true);
  assert.equal(vmu.fatLoc, 254);
  assert.equal(vmu.dirLoc, 253);
  assert.equal(vmu.userBlocks, 200);

  const files = vmu.files;
  assert.equal(files.length, 1);
  assert.equal(files[0].filename, "TESTFILE.BIN");
  assert.equal(files[0].fileType, VmuFileType.DATA);
  assert.equal(files[0].sizeBytes, BLOCK_SIZE * 2);

  const extracted = files[0].extract();
  assert.equal(extracted.length, BLOCK_SIZE * 2);
  assert.ok(extracted.subarray(0, BLOCK_SIZE).every((b) => b === 0xab));
  assert.ok(extracted.subarray(BLOCK_SIZE).every((b) => b === 0xcd));
});

test("VmuImage.toJSON() reports the file without exposing raw content", () => {
  const bytes = buildTestVmu({ filename: "GAME_SAVE", fileType: VmuFileType.GAME, contentBlocks: [new Uint8Array(BLOCK_SIZE)] });
  const vmu = new VmuImage(bytes);
  const json = vmu.toJSON();
  assert.equal(json.files.length, 1);
  assert.equal(json.files[0].filename, "GAME_SAVE");
  assert.equal(json.files[0].fileType, "game");
  assert.equal(json.files[0].sizeBytes, BLOCK_SIZE);
});

test("rejects an image that isn't exactly 128KB", () => {
  assert.throws(() => new VmuImage(new Uint8Array(100)), /128KB/);
});

// Same manual construction as buildTestVmu, but with two directory entries
// and two independent FAT chains over disjoint block ranges - buildTestVmu
// itself is left untouched since the tests above depend on its exact
// signature. This lets a write test prove a neighboring file's blocks and
// the directory itself aren't touched by an unrelated write.
function buildTestVmuTwoFiles(fileA, fileB) {
  const bytes = new Uint8Array(128 * 1024);
  const buf = new BufferView(bytes);

  const fatLoc = 254, fatSize = 1, dirLoc = 253, dirSize = 13;
  const rootOff = ROOT_BLOCK * BLOCK_SIZE;
  buf.setBytes(rootOff, new Uint8Array(16).fill(0x55));
  buf.setU16(rootOff + 0x46, fatLoc, false);
  buf.setU16(rootOff + 0x48, fatSize, false);
  buf.setU16(rootOff + 0x4a, dirLoc, false);
  buf.setU16(rootOff + 0x4c, dirSize, false);
  buf.setU16(rootOff + 0x4e, 4, false);
  buf.setU16(rootOff + 0x50, 200, false);

  const fatOff = fatLoc * BLOCK_SIZE;
  const files = [fileA, fileB];
  const firstBlocks = [];
  let nextBlock = 0;
  for (const f of files) {
    firstBlocks.push(nextBlock);
    for (let i = 0; i < f.contentBlocks.length; i++) {
      const blockNum = nextBlock + i;
      buf.setBytes(blockNum * BLOCK_SIZE, f.contentBlocks[i]);
      const isLast = i === f.contentBlocks.length - 1;
      buf.setU16(fatOff + blockNum * 2, isLast ? 0xfffa : blockNum + 1, false);
    }
    nextBlock += f.contentBlocks.length;
  }

  const dirBlockNum = dirLoc - dirSize + 1;
  const dirOff = dirBlockNum * BLOCK_SIZE;
  files.forEach((f, idx) => {
    const eOff = dirOff + idx * 32;
    bytes[eOff + 0] = f.fileType ?? VmuFileType.DATA;
    bytes[eOff + 1] = 0x00; // not copy-protected
    buf.setU16(eOff + 2, firstBlocks[idx], false);
    const nameBytes = new TextEncoder().encode(f.filename.padEnd(12, "\0").slice(0, 12));
    buf.setBytes(eOff + 4, nameBytes);
    buf.setU16(eOff + 0x18, f.contentBlocks.length, false);
    buf.setU16(eOff + 0x1a, 0, false);
  });

  return bytes;
}

test("writeFile overwrites a file's content in place without touching neighboring files", () => {
  const fileA = { filename: "FILEA.BIN", contentBlocks: [new Uint8Array(BLOCK_SIZE).fill(0xaa), new Uint8Array(BLOCK_SIZE).fill(0xaa)] };
  const fileB = { filename: "FILEB.BIN", contentBlocks: [new Uint8Array(BLOCK_SIZE).fill(0xbb), new Uint8Array(BLOCK_SIZE).fill(0xbb), new Uint8Array(BLOCK_SIZE).fill(0xbb)] };
  const bytes = buildTestVmuTwoFiles(fileA, fileB);
  const vmu = new VmuImage(bytes);

  const mutated = new Uint8Array(BLOCK_SIZE * 2).fill(0x11);
  vmu.writeFile("FILEA.BIN", mutated);

  const files = vmu.files;
  assert.equal(files.length, 2);
  const a = files.find((f) => f.filename === "FILEA.BIN");
  const b = files.find((f) => f.filename === "FILEB.BIN");
  assert.equal(a.sizeBytes, BLOCK_SIZE * 2);
  assert.equal(b.sizeBytes, BLOCK_SIZE * 3);
  assert.deepEqual(a.extract(), mutated);
  assert.ok(b.extract().every((byte) => byte === 0xbb));
});

test("writeFile throws when replacement bytes aren't the same length as the file", () => {
  const bytes = buildTestVmu({ filename: "TESTFILE.BIN", contentBlocks: [new Uint8Array(BLOCK_SIZE), new Uint8Array(BLOCK_SIZE)] });
  const vmu = new VmuImage(bytes);
  assert.throws(() => vmu.writeFile("TESTFILE.BIN", new Uint8Array(BLOCK_SIZE)), /"TESTFILE\.BIN"/);
});

test("writeFile throws for a filename that isn't on the image", () => {
  const bytes = buildTestVmu({ filename: "TESTFILE.BIN", contentBlocks: [new Uint8Array(BLOCK_SIZE)] });
  const vmu = new VmuImage(bytes);
  assert.throws(() => vmu.writeFile("NOPE.BIN", new Uint8Array(BLOCK_SIZE)), /no file named/);
});
