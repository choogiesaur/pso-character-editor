// Decrypts a DC PSO save using seed[0] plus a shuffle table solved from the
// data itself - no need to know seed[1] at all.
//
// Pipeline (mirrors FUN_8c15e2c8 in the game):
//   unshuffle with the solved reverse table (tail copied through untouched)
//   round 1: Y[w] = K1[w] - S[w]           (K1 = PSOV2 stream from seed[0])
//   round 2: P[w] = Y[w] ^ K2[w]           (K2 = PSOV2 stream from Y[1363])
// then verifies CRC-32 at offset 0 and the 0xA205B064 signature at 0x428.
//
// Usage: node decrypt-two-seed.mjs <vmu-image.bin> <0xseed0> [out.bin]
import { readFileSync, writeFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { PSOV2Encryption } from "../../src/encryption.js";
import { crc32 } from "../../src/binary.js";
import { DcCharacterView } from "../../src/dcCharacter.js";

const BLOCKS = 21;
const W_SEED = 1363;
const SIZE = 5456;

function loadSection(path) {
  const vmu = new VmuImage(new Uint8Array(readFileSync(path)));
  return new VmsFile(vmu.files.find((f) => f.filename === "PSO______SYS").extract()).dataSection;
}

function keystreams(C, seed0) {
  const dv = new DataView(C.buffer, C.byteOffset, C.length);
  const k1 = new PSOV2Encryption(seed0);
  const K1 = new Uint32Array(SIZE >>> 2);
  for (let w = 0; w < K1.length; w++) K1[w] = k1.next();
  const round2Seed = (K1[W_SEED] - dv.getUint32(W_SEED * 4, true)) >>> 0;
  const k2 = new PSOV2Encryption(round2Seed);
  const K2 = new Uint32Array(W_SEED);
  for (let w = 0; w < W_SEED; w++) K2[w] = k2.next();
  return { K1, K2, round2Seed };
}

// Solve the shuffle's reverse table: wherever plaintext is zero the unshuffled
// byte must equal (K1 - K2) at that position, so match each source index z to
// the destination p that agrees across all 21 blocks.
function solveReverse(C, K1, K2) {
  const S = new Uint8Array(BLOCKS * 256);
  const out = new DataView(S.buffer);
  for (let w = 0; w < BLOCKS * 64; w++) out.setUint32(w * 4, (K1[w] - K2[w]) >>> 0, true);
  const rev = new Int32Array(256).fill(-1);
  for (let z = 0; z < 256; z++) {
    let bestP = -1;
    let best = 0;
    for (let p = 0; p < 256; p++) {
      let hits = 0;
      for (let b = 0; b < BLOCKS; b++) if (C[b * 256 + z] === S[b * 256 + p]) hits++;
      if (hits > best) {
        best = hits;
        bestP = p;
      }
    }
    if (best >= 10) rev[z] = bestP;
  }
  return rev;
}

const path = process.argv[2];
const seed0 = Number(process.argv[3]) >>> 0;
const C = loadSection(path);
const { K1, K2, round2Seed } = keystreams(C, seed0);
const rev = solveReverse(C, K1, K2);
const unsolved = [...rev].filter((x) => x < 0).length;
console.log(`seed[0]=0x${seed0.toString(16)}  round2Seed=0x${round2Seed.toString(16)}  unsolved table entries: ${unsolved}`);
if (unsolved) console.log("  (incomplete table - decrypt will be partial)");

// unshuffle
const S = new Uint8Array(SIZE);
for (let b = 0; b < BLOCKS; b++)
  for (let z = 0; z < 256; z++) if (rev[z] >= 0) S[b * 256 + rev[z]] = C[b * 256 + z];
S.set(C.subarray(BLOCKS * 256), BLOCKS * 256); // untouched tail

// round 1 then round 2
const P = new Uint8Array(SIZE);
const pv = new DataView(P.buffer);
const sv = new DataView(S.buffer);
for (let w = 0; w < SIZE >>> 2; w++) pv.setUint32(w * 4, (K1[w] - sv.getUint32(w * 4, true)) >>> 0, true);
for (let w = 0; w < W_SEED; w++) pv.setUint32(w * 4, (pv.getUint32(w * 4, true) ^ K2[w]) >>> 0, true);

let zeros = 0;
for (const b of P) if (b === 0) zeros++;
const stored = pv.getUint32(0, true);
pv.setUint32(0, 0, true);
const actual = crc32(P);
pv.setUint32(0, stored, true);
const sig = pv.getUint32(0x428, true);
console.log(`zero bytes: ${zeros}/${SIZE}`);
console.log(`checksum: stored 0x${stored.toString(16)} computed 0x${actual.toString(16)}  ${stored === actual ? "MATCH" : "mismatch"}`);
console.log(`signature @0x428: 0x${sig.toString(16)}  ${sig === 0xa205b064 ? "MATCH (0xA205B064)" : "mismatch"}`);

try {
  const ch = new DcCharacterView(P);
  console.log(`character: name=${JSON.stringify(ch.name)} level=${ch.level} meseta=${ch.meseta}`);
} catch (e) {
  console.log("character view failed:", e.message);
}
if (process.argv[4]) {
  writeFileSync(process.argv[4], P);
  console.log(`wrote ${process.argv[4]}`);
}
