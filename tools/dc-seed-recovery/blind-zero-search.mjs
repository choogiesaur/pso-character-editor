// Blind full-32-bit round-1 seed search scored by decrypted zero-byte count.
//
// Why zero-count and not the usual checksum+signature check: those two
// criteria (CRC-32 at offset 0, signature 0xA205B064 at 0x428) are
// assumptions inherited from the GC/PC formats. A correct decrypt of a real
// DC save yields ~4762 zero bytes out of 5456 (87%), while wrong seeds top
// out around 68 across hundreds of samples - so zero-count separates
// right from wrong with a huge margin and *without* assuming anything about
// where the checksum or signature live. Earlier blind searches used the
// strict check and so could not distinguish "wrong seed" from "right seed,
// wrong format assumptions".
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { VmuImage } from "../../src/vmu.js";
import { VmsFile } from "../../src/vms.js";
import { decryptFixedSizeSection } from "../../src/encryption.js";

const THRESH = 200;
const NWORKERS = 12;
const SPACE = 0x100000000;

function getSection(path) {
  const vmu = new VmuImage(new Uint8Array(readFileSync(path)));
  const f = vmu.files.find(f => f.filename === "PSO______SYS");
  return new VmsFile(f.extract()).dataSection;
}

if (isMainThread) {
  const path = process.argv[2];
  if (!path) { console.error("usage: node blind-zero-search.mjs <vmu-image.bin>"); process.exit(1); }
  const chunk = Math.ceil(SPACE / NWORKERS);
  let done = 0, best = 0, bestSeed = 0, scanned = 0;
  const t0 = Date.now();
  console.log(`blind 32-bit zero-count search on ${path}, ${NWORKERS} workers`);
  for (let i = 0; i < NWORKERS; i++) {
    const w = new Worker(new URL(import.meta.url), { workerData: { lo: i*chunk, hi: Math.min(SPACE,(i+1)*chunk), path } });
    w.on("message", m => {
      if (m.hit) { console.log(`*** HIT seed=0x${m.seed.toString(16).padStart(8,"0")} zeros=${m.zeros}`); return; }
      if (m.progress) {
        scanned += m.progress;
        const el = (Date.now()-t0)/1000;
        console.log(`  ${scanned.toLocaleString()} / ${SPACE.toLocaleString()} (${(scanned/SPACE*100).toFixed(2)}%) @ ${Math.round(scanned/el).toLocaleString()}/s, ETA ${((SPACE-scanned)/(scanned/el)/60).toFixed(0)} min, best=${best}`);
        return;
      }
      if (m.best > best) { best = m.best; bestSeed = m.bestSeed; }
      if (++done === NWORKERS) console.log(`DONE in ${((Date.now()-t0)/60000).toFixed(1)} min. best zeros=${best} at seed 0x${bestSeed.toString(16)}`);
    });
  }
} else {
  const sec = getSection(workerData.path);
  let best = 0, bestSeed = 0, n = 0;
  for (let seed = workerData.lo; seed < workerData.hi; seed++) {
    let z = 0;
    try {
      const d = decryptFixedSizeSection(sec, seed >>> 0, false, { skipChecksum: true });
      for (let i = 0; i < d.length; i++) if (d[i] === 0) z++;
    } catch { continue; }
    if (z > best) { best = z; bestSeed = seed >>> 0; }
    if (z > THRESH) parentPort.postMessage({ hit: true, seed: seed>>>0, zeros: z });
    if ((++n & 0xffffff) === 0) parentPort.postMessage({ progress: 0x1000000 });
  }
  parentPort.postMessage({ best, bestSeed });
}
