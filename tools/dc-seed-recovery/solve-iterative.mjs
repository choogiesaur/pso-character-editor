// Solves the shuffle table exactly, by iterating a word-aware match.
//
// The naive match assumes a zero plaintext BYTE implies
// S_byte == (K1 - K2)_byte. That is only true for a fully-zero 32-bit WORD:
// round 1 is a 32-bit subtraction, so borrows cross byte boundaries, and a
// zero byte inside a partly non-zero word carries no usable constraint. Only
// ~85% of zero bytes qualify, and the ~15% that don't are what mis-assign a
// few table entries (breaking the CRC and corrupting the odd byte).
//
// Fix: bootstrap with the naive match, decrypt, note which plaintext WORDS
// came out zero, then re-solve counting only those - and rejecting any
// candidate that contradicts one. Repeat until the table stops changing.
//
// Usage: node solve-iterative.mjs <0xseed0> <img> [more.bin ...]
import { readFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { PSOV2Encryption } from "../../src/encryption.js";
import { crc32 } from "../../src/binary.js";
import { DcCharacterView } from "../../src/dcCharacter.js";

const BLOCKS = 21, W_SEED = 1363, SIZE = 5456, SHUF = BLOCKS * 256;

function loadSection(path) {
  const vmu = new VmuImage(new Uint8Array(readFileSync(path)));
  return new VmsFile(vmu.files.find((f) => f.filename === "PSO______SYS").extract()).dataSection;
}

function prep(path, seed0) {
  const C = loadSection(path);
  const dv = new DataView(C.buffer, C.byteOffset, C.length);
  const k1 = new PSOV2Encryption(seed0);
  const K1 = new Uint32Array(SIZE >>> 2);
  for (let w = 0; w < K1.length; w++) K1[w] = k1.next();
  const r2 = (K1[W_SEED] - dv.getUint32(W_SEED * 4, true)) >>> 0;
  const k2 = new PSOV2Encryption(r2);
  const K2 = new Uint32Array(W_SEED);
  for (let w = 0; w < W_SEED; w++) K2[w] = k2.next();
  const S = new Uint8Array(SHUF);
  const out = new DataView(S.buffer);
  for (let w = 0; w < SHUF >> 2; w++) out.setUint32(w * 4, (K1[w] - K2[w]) >>> 0, true);
  return { path, C, K1, K2, S, r2 };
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

// pass 1: naive byte-level match (bootstrap)
function solveNaive(files) {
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

// pass 2+: only trust blocks whose destination WORD decrypted to zero
function solveWordAware(files, masks) {
  const rev = new Int32Array(256).fill(-1);
  for (let z = 0; z < 256; z++) {
    let bestP = -1, best = -1;
    for (let p = 0; p < 256; p++) {
      let hits = 0, bad = 0;
      for (let fi = 0; fi < files.length; fi++) {
        const f = files[fi], mask = masks[fi];
        for (let b = 0; b < BLOCKS; b++) {
          const d = b * 256 + p;
          if (!mask[d >> 2]) continue;
          if (f.C[b * 256 + z] === f.S[d]) hits++; else bad++;
        }
      }
      const score = bad > 0 ? -1 : hits;
      if (score > best) { best = score; bestP = p; }
    }
    rev[z] = bestP;
  }
  return rev;
}

const seed0 = Number(process.argv[2]) >>> 0;
const files = process.argv.slice(3).map((p) => prep(p, seed0));

let rev = solveNaive(files);
for (let iter = 1; iter <= 6; iter++) {
  const masks = files.map((f) => {
    const P = decrypt(f, rev);
    const pv = new DataView(P.buffer);
    const m = new Uint8Array(SHUF >> 2);
    for (let w = 0; w < m.length; w++) m[w] = pv.getUint32(w * 4, true) === 0 ? 1 : 0;
    return m;
  });
  const next = solveWordAware(files, masks);
  const changed = [...next].filter((v, i) => v !== rev[i]).length;
  rev = next;
  const distinct = new Set([...rev]).size;
  const results = files.map((f) => (crcOk(decrypt(f, rev)) ? "ok" : "bad"));
  console.log(`iter ${iter}: ${changed} entries changed, ${distinct} distinct, CRC ${results.join(" ")}`);
  if (changed === 0) break;
}

for (const f of files) {
  const P = decrypt(f, rev);
  const pv = new DataView(P.buffer);
  let zeros = 0;
  for (const b of P) if (b === 0) zeros++;
  const sig = pv.getUint32(0x428, true);
  let info = "";
  try {
    const ch = new DcCharacterView(P);
    info = `level=${ch.level} meseta=${ch.meseta}`;
  } catch (e) { info = "view failed"; }
  console.log(`${f.path}: crc ${crcOk(P) ? "MATCH" : "mismatch"} sig ${sig === 0xa205b064 ? "ok" : "BAD"} zeros ${zeros}/${SIZE} ${info}`);
}
