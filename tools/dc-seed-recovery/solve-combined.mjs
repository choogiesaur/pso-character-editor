// Solves the shuffle table using several saves from the SAME console at once,
// then decrypts each and checks its CRC.
//
// All saves written by one console share seed[0] and seed[1], so they share
// one shuffle table. A single save only pins down the table at positions whose
// plaintext is zero; pooling the evidence from several saves (whose non-zero
// regions differ) resolves the positions any one of them leaves ambiguous.
//
// Usage: node solve-combined.mjs <0xseed0> <vmu-image.bin> [more.bin ...]
import { readFileSync } from "node:fs";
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

function streams(C, seed0) {
  const dv = new DataView(C.buffer, C.byteOffset, C.length);
  const k1 = new PSOV2Encryption(seed0);
  const K1 = new Uint32Array(SIZE >>> 2);
  for (let w = 0; w < K1.length; w++) K1[w] = k1.next();
  const round2Seed = (K1[W_SEED] - dv.getUint32(W_SEED * 4, true)) >>> 0;
  const k2 = new PSOV2Encryption(round2Seed);
  const K2 = new Uint32Array(W_SEED);
  for (let w = 0; w < W_SEED; w++) K2[w] = k2.next();
  const S = new Uint8Array(BLOCKS * 256);
  const out = new DataView(S.buffer);
  for (let w = 0; w < BLOCKS * 64; w++) out.setUint32(w * 4, (K1[w] - K2[w]) >>> 0, true);
  return { K1, K2, round2Seed, S };
}

const seed0 = Number(process.argv[2]) >>> 0;
const paths = process.argv.slice(3);
const files = paths.map((p) => {
  const C = loadSection(p);
  return { p, C, ...streams(C, seed0) };
});

// Pooled scoring: for each source index z, pick the destination p that agrees
// across the most blocks of all files combined. A tie or a weak best means the
// position stays ambiguous.
const rev = new Int32Array(256).fill(-1);
const conf = new Int32Array(256);
for (let z = 0; z < 256; z++) {
  let bestP = -1;
  let best = 0;
  let second = 0;
  for (let p = 0; p < 256; p++) {
    let hits = 0;
    for (const f of files) for (let b = 0; b < BLOCKS; b++) if (f.C[b * 256 + z] === f.S[b * 256 + p]) hits++;
    if (hits > best) {
      second = best;
      best = hits;
      bestP = p;
    } else if (hits > second) second = hits;
  }
  if (best > second) {
    rev[z] = bestP;
    conf[z] = best - second;
  }
}
const unsolved = [...rev].filter((x) => x < 0).length;
const distinct = new Set([...rev].filter((x) => x >= 0)).size;
console.log(`pooled over ${files.length} saves: ${256 - unsolved}/256 solved, ${distinct} distinct destinations`);

for (const f of files) {
  const S = new Uint8Array(SIZE);
  for (let b = 0; b < BLOCKS; b++) for (let z = 0; z < 256; z++) if (rev[z] >= 0) S[b * 256 + rev[z]] = f.C[b * 256 + z];
  S.set(f.C.subarray(BLOCKS * 256), BLOCKS * 256);
  const P = new Uint8Array(SIZE);
  const pv = new DataView(P.buffer);
  const sv = new DataView(S.buffer);
  for (let w = 0; w < SIZE >>> 2; w++) pv.setUint32(w * 4, (f.K1[w] - sv.getUint32(w * 4, true)) >>> 0, true);
  for (let w = 0; w < W_SEED; w++) pv.setUint32(w * 4, (pv.getUint32(w * 4, true) ^ f.K2[w]) >>> 0, true);
  const stored = pv.getUint32(0, true);
  pv.setUint32(0, 0, true);
  const actual = crc32(P);
  pv.setUint32(0, stored, true);
  const sig = pv.getUint32(0x428, true);
  let zeros = 0;
  for (const b of P) if (b === 0) zeros++;
  let info = "";
  try {
    const ch = new DcCharacterView(P);
    info = `name=${JSON.stringify(ch.name.text)} level=${ch.level} meseta=${ch.meseta}`;
  } catch (e) {
    info = "view failed: " + e.message;
  }
  console.log(
    `${f.p}: crc ${stored === actual ? "MATCH" : "mismatch"} sig ${sig === 0xa205b064 ? "ok" : "BAD"} zeros ${zeros}/${SIZE}  ${info}`
  );
}
