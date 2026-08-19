// End-to-end recovery of a Dreamcast PSO save's encryption state, from the
// ciphertext alone. Handles saves whose two seeds differ, which the single-seed
// path in src/encryption.js cannot decrypt at all.
//
// Background: the game (FUN_8c15e2c8) seeds the byte-shuffle from seed[1] and
// the round-1 keystream from seed[0], reading both from a two-element array.
// Saves where those happen to be equal decrypt with the existing single-seed
// code; saves where they differ never will, no matter how large the search.
//
// Three stages, none of which needs seed[1]:
//   1. Cascade seed[0] out byte by byte. PSOV2Encryption is a subtractive
//      lagged Fibonacci generator, and subtraction only carries upward, so
//      byte k of the keystream depends only on seed bytes 0..k. Requiring the
//      unshuffled tail to decrypt to zero fixes one seed byte at a time.
//      This leaves 8 candidates differing only in the top 3 bits.
//   2. Solve the shuffle table. Wherever a plaintext WORD is zero the
//      unshuffled data must equal K1 - K2, which identifies each source index's
//      destination. Pooling several saves from the same console (they share a
//      table) resolves what any one save leaves ambiguous.
//   3. Pick the right one of the 8 by CRC-32. The top bits do NOT cancel - they
//      perturb bit 30 of assorted words - so the CRC is what disambiguates.
//
// Usage: node recover.mjs <vmu-image.bin> [more-from-same-console.bin ...]
import { readFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { PSOV2Encryption } from "../../src/encryption.js";
import { crc32 } from "../../src/binary.js";

const BLOCKS = 21, W_FIRST = 1344, W_SEED = 1363, W_LAST = 1362, SIZE = 5456, SHUF = BLOCKS * 256;

function loadSection(path) {
  const vmu = new VmuImage(new Uint8Array(readFileSync(path)));
  const f = vmu.files.find((x) => x.filename === "PSO______SYS");
  if (!f) throw new Error(`${path}: no PSO______SYS`);
  return new VmsFile(f.extract()).dataSection;
}

function streams(C, seed0) {
  const dv = new DataView(C.buffer, C.byteOffset, C.length);
  const k1 = new PSOV2Encryption(seed0);
  const K1 = new Uint32Array(SIZE >>> 2);
  for (let w = 0; w < K1.length; w++) K1[w] = k1.next();
  const round2Seed = (K1[W_SEED] - dv.getUint32(W_SEED * 4, true)) >>> 0;
  const k2 = new PSOV2Encryption(round2Seed);
  const K2 = new Uint32Array(W_SEED);
  for (let w = 0; w < W_SEED; w++) K2[w] = k2.next();
  const S = new Uint8Array(SHUF);
  const out = new DataView(S.buffer);
  for (let w = 0; w < SHUF >> 2; w++) out.setUint32(w * 4, (K1[w] - K2[w]) >>> 0, true);
  return { K1, K2, S, round2Seed };
}

function tailPlain(C, seed0) {
  const k1 = new PSOV2Encryption(seed0);
  let i = 0;
  for (; i < W_FIRST; i++) k1.next();
  const Y = new Uint32Array(W_SEED - W_FIRST + 1);
  for (; i <= W_SEED; i++) Y[i - W_FIRST] = (k1.next() - C[i]) >>> 0;
  const k2 = new PSOV2Encryption(Y[Y.length - 1]);
  for (let j = 0; j < W_FIRST; j++) k2.next();
  const P = new Uint32Array(W_LAST - W_FIRST + 1);
  for (let w = 0; w < P.length; w++) P[w] = (Y[w] ^ k2.next()) >>> 0;
  return P;
}

function cascade(words) {
  let cands = [0];
  for (let k = 0; k < 4; k++) {
    const next = [];
    const shift = 8 * k;
    for (const prefix of cands) {
      for (let v = 0; v < 256; v++) {
        const seed = (prefix | (v << shift)) >>> 0;
        const P = tailPlain(words, seed);
        let ok = true;
        for (let w = 0; w < P.length; w++) if (((P[w] >>> shift) & 0xff) !== 0) { ok = false; break; }
        if (ok) next.push(seed);
      }
    }
    cands = next;
    if (!cands.length) return [];
  }
  return cands;
}

function solveTable(files) {
  const rev = new Int32Array(256).fill(-1);
  for (let z = 0; z < 256; z++) {
    let bestP = -1, best = 0;
    for (let p = 0; p < 256; p++) {
      let hits = 0;
      for (const f of files) for (let b = 0; b < BLOCKS; b++) if (f.C[b * 256 + z] === f.S[b * 256 + p]) hits++;
      if (hits > best) { best = hits; bestP = p; }
    }
    rev[z] = bestP;
  }
  return rev;
}

function decrypt(f, rev) {
  const S = new Uint8Array(SIZE);
  for (let b = 0; b < BLOCKS; b++) for (let z = 0; z < 256; z++) if (rev[z] >= 0) S[b * 256 + rev[z]] = f.C[b * 256 + z];
  S.set(f.C.subarray(SHUF), SHUF);
  const P = new Uint8Array(SIZE);
  const pv = new DataView(P.buffer), sv = new DataView(S.buffer);
  for (let w = 0; w < SIZE >>> 2; w++) pv.setUint32(w * 4, (f.K1[w] - sv.getUint32(w * 4, true)) >>> 0, true);
  for (let w = 0; w < W_SEED; w++) pv.setUint32(w * 4, (pv.getUint32(w * 4, true) ^ f.K2[w]) >>> 0, true);
  return P;
}

function crcOk(P) {
  const pv = new DataView(P.buffer);
  const stored = pv.getUint32(0, true);
  pv.setUint32(0, 0, true);
  const actual = crc32(P);
  pv.setUint32(0, stored, true);
  return stored === actual;
}

const paths = process.argv.slice(2);
if (!paths.length) {
  console.error("usage: node recover.mjs <vmu-image.bin> [more-from-same-console.bin ...]");
  process.exit(1);
}
const sections = paths.map(loadSection);
const wordsOf = (C) => {
  const dv = new DataView(C.buffer, C.byteOffset, C.length);
  const w = new Uint32Array(C.length >>> 2);
  for (let i = 0; i < w.length; i++) w[i] = dv.getUint32(i * 4, true);
  return w;
};

const cands = cascade(wordsOf(sections[0]));
console.log(`stage 1: ${cands.length} seed[0] candidates (differ only in top 3 bits)`);
if (!cands.length) {
  console.log("no candidate - this save's tail is not all-zero; cascade cannot be used as-is");
  process.exit(1);
}

let winner = null;
for (const seed0 of cands) {
  const files = sections.map((C) => ({ C, ...streams(C, seed0) }));
  const rev = solveTable(files);
  if (files.every((f) => crcOk(decrypt(f, rev)))) { winner = { seed0, rev, files }; break; }
}

if (!winner) {
  console.log("stage 3: no candidate produced a matching CRC on every save");
  process.exit(1);
}
console.log(`stage 2: shuffle table solved (${new Set([...winner.rev]).size}/256 distinct destinations)`);
console.log(`stage 3: seed[0] = 0x${winner.seed0.toString(16).padStart(8, "0")} - CRC verified on all ${paths.length} save(s)`);
for (let i = 0; i < paths.length; i++) {
  const P = decrypt(winner.files[i], winner.rev);
  const sig = new DataView(P.buffer).getUint32(0x428, true);
  let zeros = 0;
  for (const b of P) if (b === 0) zeros++;
  console.log(`  ${paths[i]}: crc ok, signature 0x${sig.toString(16)}, ${zeros}/${SIZE} zero bytes, round2Seed 0x${winner.files[i].round2Seed.toString(16)}`);
}
