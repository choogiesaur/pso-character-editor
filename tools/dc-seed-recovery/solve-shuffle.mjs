// Given a candidate seed[0] (round-1 keystream seed), solves the byte-shuffle
// permutation directly instead of brute-forcing seed[1].
//
// With seed[0] known we know K1, and the round-2 seed is readable from the
// unshuffled tail, so we know K2 too. Wherever the plaintext byte is zero:
//     0 = plaintext[w] = (K1[w] - S[w]) ^ K2[w]   =>   S[w] = K1[w] - K2[w]
// so the whole unshuffled array S is predictable at the ~87% of positions that
// are zero in a real save. S is just C permuted within each 0x100-byte block
// by one fixed table, so for each source index z we can find the destination p
// by asking which p makes C[256b+z] == S_expected[256b+p] hold across all 21
// blocks at once. A correct seed[0] yields a consistent permutation; a wrong
// one yields nothing.
//
// Usage: node solve-shuffle.mjs <vmu-image.bin> <0xseed0> [...more seeds]
import { readFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { PSOV2Encryption } from "../../src/encryption.js";

const BLOCKS = 21; // 5376 / 256 - the shuffled region
const W_SEED = 1363;

function loadSection(path) {
  const vmu = new VmuImage(new Uint8Array(readFileSync(path)));
  return new VmsFile(vmu.files.find((f) => f.filename === "PSO______SYS").extract()).dataSection;
}

function expectedUnshuffled(C, seed0) {
  const dv = new DataView(C.buffer, C.byteOffset, C.length);
  const k1 = new PSOV2Encryption(seed0);
  const K1 = new Uint32Array(W_SEED + 1);
  for (let w = 0; w <= W_SEED; w++) K1[w] = k1.next();
  const round2Seed = (K1[W_SEED] - dv.getUint32(W_SEED * 4, true)) >>> 0;

  const k2 = new PSOV2Encryption(round2Seed);
  const S = new Uint8Array(BLOCKS * 256);
  const out = new DataView(S.buffer);
  for (let w = 0; w < BLOCKS * 64; w++) out.setUint32(w * 4, (K1[w] - k2.next()) >>> 0, true);
  return { S, round2Seed };
}

function solve(C, seed0, minBlocks) {
  const { S, round2Seed } = expectedUnshuffled(C, seed0);
  const dest = new Int32Array(256).fill(-1);
  const scores = new Int32Array(256);
  for (let z = 0; z < 256; z++) {
    let bestP = -1;
    let bestScore = 0;
    for (let p = 0; p < 256; p++) {
      let hits = 0;
      for (let b = 0; b < BLOCKS; b++) if (C[b * 256 + z] === S[b * 256 + p]) hits++;
      if (hits > bestScore) {
        bestScore = hits;
        bestP = p;
      }
    }
    if (bestScore >= minBlocks) {
      dest[z] = bestP;
      scores[z] = bestScore;
    }
  }
  const solved = [...dest].filter((d) => d >= 0).length;
  const distinct = new Set([...dest].filter((d) => d >= 0)).size;
  return { dest, solved, distinct, round2Seed, scores };
}

const path = process.argv[2];
const C = loadSection(path);
for (const arg of process.argv.slice(3)) {
  const seed0 = Number(arg) >>> 0;
  const r = solve(C, seed0, 10);
  console.log(
    `seed0=0x${seed0.toString(16).padStart(8, "0")}  round2Seed=0x${r.round2Seed
      .toString(16)
      .padStart(8, "0")}  solved ${r.solved}/256 positions (${r.distinct} distinct)`
  );
}
