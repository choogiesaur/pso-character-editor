// Repairs the last few wrong entries in a solved shuffle table, using the
// save's own CRC-32 as an oracle.
//
// The pooled solve picks, for each source index, the destination that agrees
// across the most blocks. Where two destinations are nearly tied it can pick
// the wrong one, which swaps a couple of plaintext bytes and breaks the CRC.
// Because a shuffle table is a bijection, a wrong pick is almost always a
// transposition, so trying every pair swap and testing the CRC finds it.
// Swaps are tried lowest-confidence-first so the real fix turns up early.
//
// Usage: node repair-table.mjs <0xseed0> <img> [more.bin ...]
import { readFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { PSOV2Encryption } from "../../src/encryption.js";
import { crc32 } from "../../src/binary.js";
import { DcCharacterView } from "../../src/dcCharacter.js";

const BLOCKS = 21, W_SEED = 1363, SIZE = 5456;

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
  const S = new Uint8Array(BLOCKS * 256);
  const out = new DataView(S.buffer);
  for (let w = 0; w < BLOCKS * 64; w++) out.setUint32(w * 4, (K1[w] - K2[w]) >>> 0, true);
  return { path, C, K1, K2, S };
}

function decrypt(f, rev) {
  const S = new Uint8Array(SIZE);
  for (let b = 0; b < BLOCKS; b++) for (let z = 0; z < 256; z++) S[b * 256 + rev[z]] = f.C[b * 256 + z];
  S.set(f.C.subarray(BLOCKS * 256), BLOCKS * 256);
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

const seed0 = Number(process.argv[2]) >>> 0;
const files = process.argv.slice(3).map((p) => prep(p, seed0));

// pooled solve, keeping the confidence margin per position
const rev = new Int32Array(256);
const margin = new Int32Array(256);
for (let z = 0; z < 256; z++) {
  let bestP = 0, best = -1, second = -1;
  for (let p = 0; p < 256; p++) {
    let hits = 0;
    for (const f of files) for (let b = 0; b < BLOCKS; b++) if (f.C[b * 256 + z] === f.S[b * 256 + p]) hits++;
    if (hits > best) { second = best; best = hits; bestP = p; }
    else if (hits > second) second = hits;
  }
  rev[z] = bestP;
  margin[z] = best - second;
}
const order = [...Array(256).keys()].sort((a, b) => margin[a] - margin[b]);
console.log(`lowest-confidence positions: ${order.slice(0, 10).map((z) => `${z}(m=${margin[z]})`).join(" ")}`);
console.log(`baseline: ${files.map((f) => (crcOk(decrypt(f, rev)) ? "ok" : "bad")).join(" ")}`);

let fixed = null;
outer: for (let i = 0; i < 256 && !fixed; i++) {
  for (let j = i + 1; j < 256; j++) {
    const z1 = order[i], z2 = order[j];
    const t = rev[z1]; rev[z1] = rev[z2]; rev[z2] = t;
    if (files.every((f) => crcOk(decrypt(f, rev)))) { fixed = [z1, z2]; break outer; }
    const u = rev[z1]; rev[z1] = rev[z2]; rev[z2] = u;
  }
}

if (fixed) {
  console.log(`FIXED by swapping table entries ${fixed[0]} and ${fixed[1]} - all CRCs now match`);
  for (const f of files) {
    const P = decrypt(f, rev);
    const ch = new DcCharacterView(P);
    console.log(`  ${f.path}: crc ok, level=${ch.level} meseta=${ch.meseta}`);
  }
} else {
  console.log("no single transposition fixes every CRC (more than one entry is wrong)");
}
