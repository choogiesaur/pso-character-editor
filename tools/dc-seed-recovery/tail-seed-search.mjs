// Recovers the round-1 keystream seed (seed[0]) of a DC PSO save WITHOUT
// needing the shuffle seed.
//
// Why this works: the JP executable's decrypt routine (FUN_8c15e2c8 at
// 0x8c15e2c8) seeds the byte-shuffle from seed[1] but the round-1 subtract
// keystream from seed[0], reading both out of a 2-element array at
// 0x8c4c3190. src/encryption.js assumes a single seed drives both, so a plain
// 32-bit search can only ever succeed on saves where seed[0] == seed[1].
//
// ShuffleTables.shuffle only permutes within whole 0x100-byte blocks and
// copies the trailing (size & 0xff) bytes through untouched. For the
// 5456-byte (0x1550) DC struct that tail is bytes [5376, 5456) - and the
// round-2 seed lives at offset 5452, inside it. So the tail is fully
// decryptable from seed[0] alone:
//   Y[w]         = K1[w] - C[w]        (K1 = PSOV2 stream from seed[0])
//   round2Seed   = Y[1363]
//   plaintext[w] = Y[w] ^ K2[w] == 0   (K2 = PSOV2 stream from round2Seed)
// for w in 1344..1362. Those 76 bytes are all zero in a real save (verified
// against a reference card with its known-correct seed), so an all-zero match
// is an overwhelming signal - and needs no checksum or signature assumption,
// unlike every earlier search.
//
// Usage:
//   node tail-seed-search.mjs <vmu-image.bin> verify <0xseed>
//   node tail-seed-search.mjs <vmu-image.bin> smart
//   node tail-seed-search.mjs <vmu-image.bin> blind
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { PSOV2Encryption } from "../../src/encryption.js";
import { generatePrimes, seedForSmartIndex, PRIME_MAX, SMART_SPACE_SIZE } from "../../src/dcSeedSearch.js";

const W_FIRST = 1344; // 5376 / 4 - first word of the unshuffled tail
const W_SEED = 1363; // 5452 / 4 - word holding the round-2 seed
const W_LAST = 1362; // last word covered by the round-2 XOR

function loadWords(path) {
  const vmu = new VmuImage(new Uint8Array(readFileSync(path)));
  const sec = new VmsFile(vmu.files.find((f) => f.filename === "PSO______SYS").extract()).dataSection;
  const dv = new DataView(sec.buffer, sec.byteOffset, sec.length);
  const words = new Uint32Array(sec.length >>> 2);
  for (let i = 0; i < words.length; i++) words[i] = dv.getUint32(i * 4, true);
  return words;
}

// Returns how many of the tail's 76 plaintext bytes decrypt to zero.
// Not an all-or-nothing test: that region is usually entirely zero but can
// carry content (one reference card has only 30 of 76 zero), so requiring 76 would
// miss real saves. Random data averages 0.3 zeros across 76 bytes, so a
// threshold of ~10 still leaves an expected false-positive count far below 1
// over the whole 32-bit space.
function tailZeroCount(C, seed) {
  const k1 = new PSOV2Encryption(seed);
  let i = 0;
  for (; i < W_FIRST; i++) k1.next();
  const Y = new Uint32Array(W_SEED - W_FIRST + 1);
  for (; i <= W_SEED; i++) Y[i - W_FIRST] = (k1.next() - C[i]) >>> 0;

  const k2 = new PSOV2Encryption(Y[W_SEED - W_FIRST]);
  for (let j = 0; j < W_FIRST; j++) k2.next();
  let zeros = 0;
  for (let w = W_FIRST; w <= W_LAST; w++) {
    const p = (Y[w - W_FIRST] ^ k2.next()) >>> 0;
    if ((p & 0xff) === 0) zeros++;
    if ((p & 0xff00) === 0) zeros++;
    if ((p & 0xff0000) === 0) zeros++;
    if ((p & 0xff000000) === 0) zeros++;
  }
  return zeros;
}
const THRESHOLD = 10;

if (isMainThread) {
  const path = process.argv[2];
  const mode = process.argv[3] ?? "smart";
  if (!path) {
    console.error("usage: node tail-seed-search.mjs <vmu-image.bin> [verify <seed> | smart | blind]");
    process.exit(1);
  }
  if (mode === "verify") {
    const seed = Number(process.argv[4]) >>> 0;
    console.log(`verify 0x${seed.toString(16)} on ${path}: ${tailZeroCount(loadWords(path), seed)} / 76 tail bytes zero`);
    process.exit(0);
  }
  const NW = 12;
  const SPACE = mode === "blind" ? 0x100000000 : SMART_SPACE_SIZE;
  const chunk = Math.ceil(SPACE / NW);
  let done = 0;
  let scanned = 0;
  let best = 0;
  const t0 = Date.now();
  console.log(`${mode} tail-seed search on ${path}: ${SPACE.toLocaleString()} candidates, ${NW} workers`);
  for (let i = 0; i < NW; i++) {
    const w = new Worker(new URL(import.meta.url), {
      workerData: { lo: i * chunk, hi: Math.min(SPACE, (i + 1) * chunk), path, mode },
    });
    w.on("message", (m) => {
      if (m.hit) {
        console.log(`*** FOUND seed[0] = 0x${m.seed.toString(16).padStart(8, "0")} (${m.zeros}/76 tail zeros)`);
        return;
      }
      if (m.best !== undefined) { if (m.best > best) best = m.best; return; }
      if (m.progress) {
        scanned += m.progress;
        const el = (Date.now() - t0) / 1000;
        console.log(
          `  ${((scanned / SPACE) * 100).toFixed(2)}% @ ${Math.round(scanned / el).toLocaleString()}/s ETA ${(
            (SPACE - scanned) / (scanned / el) / 60
          ).toFixed(0)}min`
        );
        return;
      }
      if (++done === NW) console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s; best tail-zero count seen = ${best}/76`);
    });
  }
} else {
  const C = loadWords(workerData.path);
  const primes = workerData.mode === "smart" ? generatePrimes(PRIME_MAX) : null;
  let n = 0;
  let bestLocal = 0;
  for (let i = workerData.lo; i < workerData.hi; i++) {
    const seed = primes ? seedForSmartIndex(primes, i) : i >>> 0;
    const z = tailZeroCount(C, seed);
    if (z > bestLocal) bestLocal = z;
    if (z >= THRESHOLD) parentPort.postMessage({ hit: true, seed, zeros: z });
    if ((++n & 0x3fffff) === 0) parentPort.postMessage({ progress: 0x400000 });
  }
  parentPort.postMessage({ best: bestLocal });
}
