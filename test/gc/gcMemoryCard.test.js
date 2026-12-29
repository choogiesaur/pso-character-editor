import { test } from "node:test";
import assert from "node:assert/strict";
import { GcMemoryCard, isMemoryCardImage, BLOCK_SIZE, FIRST_DATA_BLOCK } from "../../src/gcMemoryCard.js";

const DIR_ENTRY_SIZE = 0x40;
const DIR_UPDATE_COUNTER = 0x1ffa;
const BAT_UPDATE_COUNTER = 4;
const BAT_MAP = 0x0a;
const BAT_END = 0xffff;
const TOTAL_BLOCKS = 16;

// Builds a card image by hand rather than reusing the reader's own constants
// for layout, so a change to either side shows up as a failure here.
function buildCard(files, { dirBlock = 1, staleDirBlock = 2, batBlock = 3 } = {}) {
  const bytes = new Uint8Array(TOTAL_BLOCKS * BLOCK_SIZE).fill(0xff);
  const dv = new DataView(bytes.buffer);

  // Both directory copies start empty; only the live one gets entries, so a
  // reader that picks the stale copy finds nothing.
  dv.setUint16(dirBlock * BLOCK_SIZE + DIR_UPDATE_COUNTER, 7, false);
  dv.setUint16(staleDirBlock * BLOCK_SIZE + DIR_UPDATE_COUNTER, 3, false);
  dv.setUint16(batBlock * BLOCK_SIZE + BAT_UPDATE_COUNTER, 7, false);
  dv.setUint16(4 * BLOCK_SIZE + BAT_UPDATE_COUNTER, 3, false);
  // An all-0xff BAT would look like every block ends its own chain; clear the
  // live one so the entries written below are the only chains present.
  bytes.fill(0, batBlock * BLOCK_SIZE + BAT_MAP, batBlock * BLOCK_SIZE + BLOCK_SIZE);

  files.forEach((file, i) => {
    const o = dirBlock * BLOCK_SIZE + i * DIR_ENTRY_SIZE;
    bytes.set(new TextEncoder().encode(file.gameId), o);
    bytes.set(new TextEncoder().encode(file.makerId), o + 4);
    bytes.fill(0, o + 8, o + 8 + 0x20);
    bytes.set(new TextEncoder().encode(file.filename), o + 8);
    dv.setUint32(o + 0x28, file.modifiedTimestamp ?? 0, false);
    dv.setUint16(o + 0x36, file.blocks[0], false);
    dv.setUint16(o + 0x38, file.blocks.length, false);

    file.blocks.forEach((block, j) => {
      bytes.fill(file.fill, block * BLOCK_SIZE, (block + 1) * BLOCK_SIZE);
      const next = j + 1 < file.blocks.length ? file.blocks[j + 1] : BAT_END;
      dv.setUint16(batBlock * BLOCK_SIZE + BAT_MAP + (block - FIRST_DATA_BLOCK) * 2, next, false);
    });
  });
  return bytes;
}

// Deliberately interleaved: file A is not contiguous, and its blocks are not in
// ascending order, so only a reader that actually follows the block chain gets
// them back in the right order.
const FILE_A = { gameId: "GPOP", makerId: "8P", filename: "PSO_CHARACTER", blocks: [5, 8, 6], fill: 0xa1, modifiedTimestamp: 12345 };
const FILE_B = { gameId: "GPOP", makerId: "8P", filename: "PSO_SYSTEM", blocks: [7, 9], fill: 0xb2 };

test("lists the files on a card image", () => {
  const card = new GcMemoryCard(buildCard([FILE_A, FILE_B]));
  const files = card.files;
  assert.equal(files.length, 2);
  assert.equal(files[0].filename, "PSO_CHARACTER");
  assert.equal(files[0].gameId, "GPOP");
  assert.equal(files[0].makerId, "8P");
  assert.equal(files[0].blockCount, 3);
  assert.equal(files[0].sizeBytes, 3 * BLOCK_SIZE);
  assert.equal(files[0].modifiedTimestamp, 12345);
  assert.equal(files[1].filename, "PSO_SYSTEM");
});

test("extracts a file by following its block chain, not by assuming it's contiguous", () => {
  const card = new GcMemoryCard(buildCard([FILE_A, FILE_B]));
  const extracted = card.files.find((f) => f.filename === "PSO_CHARACTER").extract();

  // .gci form: the 0x40-byte directory entry, then the data blocks.
  assert.equal(extracted.length, DIR_ENTRY_SIZE + 3 * BLOCK_SIZE);
  assert.equal(new TextDecoder().decode(extracted.subarray(0, 4)), "GPOP");
  assert.ok(extracted.subarray(DIR_ENTRY_SIZE).every((b) => b === 0xa1));

  // Block 7 sits inside file A's block range but belongs to file B, and must
  // not have been swept up by the extraction.
  const other = card.files.find((f) => f.filename === "PSO_SYSTEM").extract();
  assert.ok(other.subarray(DIR_ENTRY_SIZE).every((b) => b === 0xb2));
});

test("reads the directory copy with the higher update counter", () => {
  // Same card, but the entries are written into what was the stale copy - the
  // reader should follow the counter, not the block number.
  const card = new GcMemoryCard(buildCard([FILE_A], { dirBlock: 2, staleDirBlock: 1 }));
  assert.deepEqual(card.files.map((f) => f.filename), ["PSO_CHARACTER"]);
});

test("rejects a file whose block chain is shorter than the directory claims", () => {
  const bytes = buildCard([FILE_A]);
  // Cut the chain after its first block while leaving the count at 3.
  new DataView(bytes.buffer).setUint16(3 * BLOCK_SIZE + BAT_MAP + (5 - FIRST_DATA_BLOCK) * 2, BAT_END, false);
  const file = new GcMemoryCard(bytes).files[0];
  assert.throws(() => file.extract(), /block chain ended after 1 blocks/);
});

test("rejects an image that isn't a whole number of blocks", () => {
  assert.throws(() => new GcMemoryCard(new Uint8Array(BLOCK_SIZE * 8 + 1)), /memory card image/);
});

test("writeFile replaces only the named file's blocks, in chain order", () => {
  const original = buildCard([FILE_A, FILE_B]);
  const bytes = original.slice();
  const card = new GcMemoryCard(bytes);
  const replacement = card.files[0].extract();
  [1, 2, 3].forEach((v, i) => replacement.fill(v, DIR_ENTRY_SIZE + i * BLOCK_SIZE, DIR_ENTRY_SIZE + (i + 1) * BLOCK_SIZE));
  card.writeFile(FILE_A, replacement);

  assert.deepEqual(new GcMemoryCard(bytes).files[0].extract(), replacement);
  for (let block = 0; block < TOTAL_BLOCKS; block++) {
    if (FILE_A.blocks.includes(block)) continue;
    const range = [block * BLOCK_SIZE, (block + 1) * BLOCK_SIZE];
    assert.deepEqual(bytes.subarray(...range), original.subarray(...range), `block ${block} must be untouched`);
  }
});

test("writeFile refuses a missing file or a different size", () => {
  const card = new GcMemoryCard(buildCard([FILE_A]));
  assert.throws(() => card.writeFile({ ...FILE_A, gameId: "GPOE" }, card.files[0].extract()), /no file named/);
  assert.throws(() => card.writeFile(FILE_A, new Uint8Array(BLOCK_SIZE)), /resizing isn't supported/);
});

test("tells a whole card image from a .gci by size", () => {
  assert.ok(isMemoryCardImage(new Uint8Array(64 * BLOCK_SIZE)));
  assert.ok(isMemoryCardImage(new Uint8Array(2048 * BLOCK_SIZE)));
  assert.ok(!isMemoryCardImage(new Uint8Array(DIR_ENTRY_SIZE + 64 * BLOCK_SIZE)));
  assert.ok(!isMemoryCardImage(new Uint8Array(16 * BLOCK_SIZE)), "a 128 KB Dreamcast VMU is not a GC card");
});
