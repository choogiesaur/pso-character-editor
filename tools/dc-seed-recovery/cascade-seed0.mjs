// Recovers seed[0] (the round-1 keystream seed) byte by byte - ~1000 trials
// instead of a 2^32 brute force.
//
// The PSOV2 generator is a lagged Fibonacci generator built from 32-bit
// SUBTRACTION, and its seeding is subtraction too. Subtraction only propagates
// borrows upward, so byte k of every keystream word is a function of seed bytes
// 0..k alone - the higher seed bytes cannot influence it. The round-2 seed is
// itself read out of the (unshuffled) tail, so the same property carries
// through round 2, and therefore byte k of the decrypted tail depends only on
// seed[0] bytes 0..k.
//
// So: fix byte 0 by requiring byte 0 of all 19 tail words to decrypt to zero,
// then byte 1, and so on. Each level tests 256 values per surviving prefix.
//
// This also explains the earlier false positives: any seed sharing the correct
// low byte reproduces all 19 zero low bytes, which is why a plain zero-count
// search kept returning unrelated seeds that "looked" partially right.
//
// Assumes the 76-byte tail [5376, 5452) is all zero in the plaintext, which is
// true of most real saves (three of four reference cards are 76/76), but not
// guaranteed - one is only 30/76 - so a card that carries data there needs the
// cascade stopped early.
//
// Usage: node cascade-seed0.mjs <vmu-image.bin>
import { readFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { PSOV2Encryption } from "../../src/encryption.js";

const W_FIRST = 1344;
const W_SEED = 1363;
const W_LAST = 1362;
const NWORDS = W_LAST - W_FIRST + 1; // 19

function loadWords(path) {
  const vmu = new VmuImage(new Uint8Array(readFileSync(path)));
  const sec = new VmsFile(vmu.files.find((f) => f.filename === "PSO______SYS").extract()).dataSection;
  const dv = new DataView(sec.buffer, sec.byteOffset, sec.length);
  const w = new Uint32Array(sec.length >>> 2);
  for (let i = 0; i < w.length; i++) w[i] = dv.getUint32(i * 4, true);
  return w;
}

function tailPlain(C, seed) {
  const k1 = new PSOV2Encryption(seed);
  let i = 0;
  for (; i < W_FIRST; i++) k1.next();
  const Y = new Uint32Array(NWORDS + 1);
  for (; i <= W_SEED; i++) Y[i - W_FIRST] = (k1.next() - C[i]) >>> 0;
  const k2 = new PSOV2Encryption(Y[NWORDS]);
  for (let j = 0; j < W_FIRST; j++) k2.next();
  const out = new Uint32Array(NWORDS);
  for (let w = 0; w < NWORDS; w++) out[w] = (Y[w] ^ k2.next()) >>> 0;
  return out;
}

function byteLevelOk(C, seed, k) {
  const p = tailPlain(C, seed);
  const shift = 8 * k;
  for (let w = 0; w < NWORDS; w++) if (((p[w] >>> shift) & 0xff) !== 0) return false;
  return true;
}

export function cascade(C) {
  let cands = [0];
  for (let k = 0; k < 4; k++) {
    const next = [];
    for (const prefix of cands) {
      for (let v = 0; v < 256; v++) {
        const seed = (prefix | (v << (8 * k))) >>> 0;
        if (byteLevelOk(C, seed, k)) next.push(seed);
      }
    }
    cands = next;
    console.log(`  byte ${k}: ${cands.length} surviving prefixes`);
    if (cands.length === 0) return [];
  }
  return cands;
}

const path = process.argv[2];
const C = loadWords(path);
console.log(`cascade recovery of seed[0] on ${path}`);
const found = cascade(C);
for (const s of found) {
  const p = tailPlain(C, s);
  let z = 0;
  for (const w of p) {
    if ((w & 0xff) === 0) z++;
    if ((w & 0xff00) === 0) z++;
    if ((w & 0xff0000) === 0) z++;
    if ((w & 0xff000000) === 0) z++;
  }
  console.log(`  candidate seed[0] = 0x${s.toString(16).padStart(8, "0")}  (tail ${z}/76 zero)`);
}
