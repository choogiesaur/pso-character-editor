#!/usr/bin/env node
// Brute-forces the round-1 seed (serial number) for a DC .vms character
// save by trying every 32-bit value and checking whether the resulting
// decryption's checksum (first 4 bytes, CRC-32 over the whole decrypted
// buffer) verifies - the same convention GC/PC fixed-size data sections
// use. This is unconfirmed for DC specifically (see src/magStats.js-style
// caveats elsewhere in this project), but validated here structurally: a
// spot-check against a known-correct GC seed found exactly one match in a
// 100,000-value range around it and zero false positives, so a genuine
// checksum match found this way is very unlikely to be a fluke (CRC-32
// gives roughly a 1-in-4-billion false-positive rate per wrong seed).
//
// Usage: node bin/find-dc-seed.js <path-to-vms>

import { readFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { VmsFile } from "../src/vms.js";
import { decryptFixedSizeSection } from "../src/encryption.js";

const THIS_FILE = fileURLToPath(import.meta.url);
const PROGRESS_INTERVAL = 200_000;

if (isMainThread) {
  main();
} else {
  runWorker();
}

function main() {
  const vmsPath = process.argv[2];
  if (!vmsPath) {
    console.error("Usage: node bin/find-dc-seed.js <path-to-vms>");
    process.exit(1);
  }

  const bytes = new Uint8Array(readFileSync(vmsPath));
  const vms = new VmsFile(bytes);
  console.log(`Loaded ${vmsPath}: dataSize=${vms.dataSize}, headerChecksumCorrect=${vms.checksumCorrect}`);
  const dataSection = vms.dataSection;

  const numWorkers = os.cpus().length;
  const totalSpace = 0x100000000;
  const chunkSize = Math.ceil(totalSpace / numWorkers);

  console.log(`Searching the full 32-bit seed space with ${numWorkers} workers (~${(totalSpace / 35000 / numWorkers / 60).toFixed(0)} min estimated)...`);

  let found = false;
  let totalAttempts = 0;
  const workerAttempts = new Array(numWorkers).fill(0);
  const startTime = Date.now();
  const workers = [];

  const progressTimer = setInterval(() => {
    if (found) return;
    totalAttempts = workerAttempts.reduce((a, b) => a + b, 0);
    const elapsedSec = (Date.now() - startTime) / 1000;
    const rate = totalAttempts / elapsedSec;
    const remaining = totalSpace - totalAttempts;
    const etaMin = rate > 0 ? remaining / rate / 60 : NaN;
    console.log(
      `progress: ${totalAttempts.toLocaleString()} / ${totalSpace.toLocaleString()} ` +
        `(${((totalAttempts / totalSpace) * 100).toFixed(2)}%) @ ${rate.toFixed(0)}/sec, ETA ${etaMin.toFixed(1)} min`
    );
  }, 15000);

  for (let i = 0; i < numWorkers; i++) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize, totalSpace);
    const worker = new Worker(THIS_FILE, { workerData: { dataSection, start, end, workerIndex: i } });
    workers.push(worker);
    worker.on("message", (msg) => {
      if (msg.type === "progress") {
        workerAttempts[i] = msg.count;
      } else if (msg.type === "found" && !found) {
        found = true;
        clearInterval(progressTimer);
        console.log(`\nFOUND seed: ${msg.seed} = 0x${msg.seed.toString(16).padStart(8, "0")}`);
        console.log(`(searched ${(workerAttempts.reduce((a, b) => a + b, 0)).toLocaleString()} candidates in ${((Date.now() - startTime) / 1000).toFixed(0)}s)`);
        for (const w of workers) w.terminate();
        process.exit(0);
      } else if (msg.type === "done") {
        // This worker exhausted its range with no match.
      }
    });
  }

  process.on("SIGINT", () => {
    for (const w of workers) w.terminate();
    process.exit(130);
  });
}

function runWorker() {
  const { dataSection, start, end, workerIndex } = workerData;
  const data = new Uint8Array(dataSection);
  let count = 0;
  for (let seed = start; seed < end; seed++) {
    count++;
    if (count % PROGRESS_INTERVAL === 0) {
      parentPort.postMessage({ type: "progress", count });
    }
    try {
      decryptFixedSizeSection(data, seed >>> 0, false, { skipChecksum: false });
      parentPort.postMessage({ type: "found", seed: seed >>> 0 });
      return;
    } catch {
      // wrong seed, keep going
    }
  }
  parentPort.postMessage({ type: "progress", count });
  parentPort.postMessage({ type: "done", workerIndex });
}
