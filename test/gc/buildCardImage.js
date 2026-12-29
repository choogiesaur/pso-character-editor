// Assembles a 4 Mbit memory card image from .gci files, for tests that need a
// whole card holding real saves.
const BLOCK_SIZE = 8192;
const TOTAL_BLOCKS = 64;

export function buildCardImage(gcis) {
  const bytes = new Uint8Array(TOTAL_BLOCKS * BLOCK_SIZE).fill(0xff);
  const dv = new DataView(bytes.buffer);
  bytes.fill(0, 3 * BLOCK_SIZE, 5 * BLOCK_SIZE);
  for (const [i, counter] of [7, 3].entries()) {
    dv.setUint16((1 + i) * BLOCK_SIZE + 0x1ffa, counter);
    dv.setUint16((3 + i) * BLOCK_SIZE + 4, counter);
  }
  // Allocated from the top of the card downwards, so no file is contiguous in
  // ascending order.
  let nextBlock = TOTAL_BLOCKS - 1;
  gcis.forEach((gci, i) => {
    const count = (gci.length - 0x40) / BLOCK_SIZE;
    const entry = BLOCK_SIZE + i * 0x40;
    bytes.set(gci.subarray(0, 0x40), entry);
    dv.setUint16(entry + 0x36, nextBlock);
    dv.setUint16(entry + 0x38, count);
    for (let j = 0; j < count; j++) {
      const block = nextBlock--;
      bytes.set(gci.subarray(0x40 + j * BLOCK_SIZE, 0x40 + (j + 1) * BLOCK_SIZE), block * BLOCK_SIZE);
      dv.setUint16(3 * BLOCK_SIZE + 0x0a + (block - 5) * 2, j + 1 < count ? block - 1 : 0xffff);
    }
  });
  return bytes;
}
