// Finds seed[1] by scoring candidates against a shuffle table solved from the
// data, tolerating a few wrong entries in that solved table.
//
// The pooled solve can mis-assign a couple of positions (a transposition shows
// up as e.g. "Shaäow" instead of "Shadow" and a failing CRC), so requiring an
// exact 256/256 match would reject the true seed. Scoring instead lets the
// correct seed[1] stand out - it agrees on ~254 entries while wrong seeds
// agree on ~1.
//
// Usage: node score-shuffle-seed.mjs <0xseed0> <mode:smart|blind> <img> [img...]
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { PSOV2Encryption, ShuffleTables } from "../../src/encryption.js";
import { generatePrimes, seedForSmartIndex, PRIME_MAX, SMART_SPACE_SIZE } from "../../src/dcSeedSearch.js";

const BLOCKS = 21;
const W_SEED = 1363;
const SIZE = 5456;

function loadSection(path) {
  const vmu = new VmuImage(new Uint8Array(readFileSync(path)));
  return new VmsFile(vmu.files.find((f) => f.filename === "PSO______SYS").extract()).dataSection;
}

function solvePooled(paths, seed0) {
  const files = paths.map((p) => {
    const C = loadSection(p);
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
    return { C, S };
  });
  const rev = new Int32Array(256).fill(-1);
  for (let z = 0; z < 256; z++) {
    let bestP = -1;
    let best = 0;
    let second = 0;
    for (let p = 0; p < 256; p++) {
      let hits = 0;
      for (const f of files) for (let b = 0; b < BLOCKS; b++) if (f.C[b * 256 + z] === f.S[b * 256 + p]) hits++;
      if (hits > best) { second = best; best = hits; bestP = p; }
      else if (hits > second) second = hits;
    }
    if (best > second) rev[z] = bestP;
  }
  return rev;
}

if (isMainThread) {
  const seed0 = Number(process.argv[2]) >>> 0;
  const mode = process.argv[3] ?? "smart";
  const paths = process.argv.slice(4);
  const rev = Array.from(solvePooled(paths, seed0));
  console.log(`solved table has ${rev.filter((x) => x >= 0).length}/256 entries; searching ${mode} space for seed[1]`);
  const NW = 12;
  const SPACE = mode === "blind" ? 0x100000000 : SMART_SPACE_SIZE;
  const chunk = Math.ceil(SPACE / NW);
  let done = 0, best = 0, bestSeed = 0, scanned = 0;
  const t0 = Date.now();
  for (let i = 0; i < NW; i++) {
    const w = new Worker(new URL(import.meta.url), {
      workerData: { lo: i * chunk, hi: Math.min(SPACE, (i + 1) * chunk), rev, mode },
    });
    w.on("message", (m) => {
      if (m.progress) {
        scanned += m.progress;
        const el = (Date.now() - t0) / 1000;
        console.log(`  ${((scanned / SPACE) * 100).toFixed(1)}% @ ${Math.round(scanned / el).toLocaleString()}/s ETA ${((SPACE - scanned) / (scanned / el) / 60).toFixed(0)}min best=${best}`);
        return;
      }
      if (m.best > best) { best = m.best; bestSeed = m.bestSeed; }
      if (++done === NW) console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s: best seed[1] = 0x${bestSeed.toString(16).padStart(8, "0")} matching ${best}/256 entries`);
    });
  }
} else {
  const { rev, mode, lo, hi } = workerData;
  const primes = mode === "smart" ? generatePrimes(PRIME_MAX) : null;
  let best = 0, bestSeed = 0, n = 0;
  for (let i = lo; i < hi; i++) {
    const seed = primes ? seedForSmartIndex(primes, i) : i >>> 0;
    const t = new ShuffleTables(new PSOV2Encryption(seed));
    let hits = 0;
    for (let z = 0; z < 256; z++) if (rev[z] >= 0 && t.reverse[z] === rev[z]) hits++;
    if (hits > best) { best = hits; bestSeed = seed; }
    if ((++n & 0x3fffff) === 0) parentPort.postMessage({ progress: 0x400000 });
  }
  parentPort.postMessage({ best, bestSeed });
}
