// Stage 2 of the two-seed recovery: given a candidate seed[0], solve as much
// of the shuffle's reverse table as the zero-plaintext positions allow, then
// find the seed[1] whose ShuffleTables reproduces those entries.
//
// The solved entries ARE entries of ShuffleTables.reverse (decryption calls
// shuffle(..., reverse=true), i.e. dest[block + reverse[z]] = src[block + z]),
// so this is a direct match rather than another statistical test - a wrong
// seed[1] disagrees on the first entry or two.
//
// Usage: node find-shuffle-seed.mjs <vmu-image.bin> <0xseed0> [smart|blind]
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { PSOV2Encryption, ShuffleTables } from "../../src/encryption.js";
import { generatePrimes, seedForSmartIndex, PRIME_MAX, SMART_SPACE_SIZE } from "../../src/dcSeedSearch.js";

const BLOCKS = 21;
const W_SEED = 1363;

function loadSection(path) {
  const vmu = new VmuImage(new Uint8Array(readFileSync(path)));
  return new VmsFile(vmu.files.find((f) => f.filename === "PSO______SYS").extract()).dataSection;
}

export function solveReverseTable(C, seed0, minBlocks = 10) {
  const dv = new DataView(C.buffer, C.byteOffset, C.length);
  const k1 = new PSOV2Encryption(seed0);
  const K1 = new Uint32Array(W_SEED + 1);
  for (let w = 0; w <= W_SEED; w++) K1[w] = k1.next();
  const round2Seed = (K1[W_SEED] - dv.getUint32(W_SEED * 4, true)) >>> 0;
  const k2 = new PSOV2Encryption(round2Seed);
  const S = new Uint8Array(BLOCKS * 256);
  const out = new DataView(S.buffer);
  for (let w = 0; w < BLOCKS * 64; w++) out.setUint32(w * 4, (K1[w] - k2.next()) >>> 0, true);

  const known = [];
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
    if (bestScore >= minBlocks) known.push([z, bestP]);
  }
  return { known, round2Seed };
}

if (isMainThread) {
  const path = process.argv[2];
  const seed0 = Number(process.argv[3]) >>> 0;
  const mode = process.argv[4] ?? "smart";
  const C = loadSection(path);
  const { known, round2Seed } = solveReverseTable(C, seed0);
  console.log(
    `seed0=0x${seed0.toString(16)} round2Seed=0x${round2Seed.toString(16)}: ${known.length} known reverse-table entries`
  );
  if (known.length < 8) {
    console.log("too few known entries to identify seed[1] reliably");
    process.exit(1);
  }
  const NW = 12;
  const SPACE = mode === "blind" ? 0x100000000 : SMART_SPACE_SIZE;
  const chunk = Math.ceil(SPACE / NW);
  let done = 0;
  let scanned = 0;
  const t0 = Date.now();
  console.log(`searching ${mode} space (${SPACE.toLocaleString()}) for seed[1], ${NW} workers`);
  for (let i = 0; i < NW; i++) {
    const w = new Worker(new URL(import.meta.url), {
      workerData: { lo: i * chunk, hi: Math.min(SPACE, (i + 1) * chunk), known, mode },
    });
    w.on("message", (m) => {
      if (m.hit) {
        console.log(`*** FOUND seed[1] = 0x${m.seed.toString(16).padStart(8, "0")}`);
        return;
      }
      if (m.progress) {
        scanned += m.progress;
        const el = (Date.now() - t0) / 1000;
        console.log(
          `  ${((scanned / SPACE) * 100).toFixed(1)}% @ ${Math.round(scanned / el).toLocaleString()}/s ETA ${(
            (SPACE - scanned) / (scanned / el) / 60
          ).toFixed(0)}min`
        );
        return;
      }
      if (++done === NW) console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    });
  }
} else {
  const { known, mode, lo, hi } = workerData;
  const primes = mode === "smart" ? generatePrimes(PRIME_MAX) : null;
  let n = 0;
  for (let i = lo; i < hi; i++) {
    const seed = primes ? seedForSmartIndex(primes, i) : i >>> 0;
    const tables = new ShuffleTables(new PSOV2Encryption(seed));
    let ok = true;
    for (const [z, p] of known) {
      if (tables.reverse[z] !== p) {
        ok = false;
        break;
      }
    }
    if (ok) parentPort.postMessage({ hit: true, seed });
    if ((++n & 0x3fffff) === 0) parentPort.postMessage({ progress: 0x400000 });
  }
  parentPort.postMessage({ done: true });
}
