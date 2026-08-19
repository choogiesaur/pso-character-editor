#!/usr/bin/env node
// Finds the round-1 seed (= the PSO account's serial number) for a DC .vms
// character save.
//
// Tries src/dcSeedRecovery.js first: it works the seed out directly from the
// ciphertext, in milliseconds, for the great majority of saves. See that
// file and tools/dc-seed-recovery/README.md for how.
//
// Falls back to the brute-force search below only if that fails. Worth
// understanding this fallback's real limits before waiting on it: the save
// cipher takes two independent seeds, one for a byte-shuffle table and one
// for the round-1 keystream this script searches for, and this search
// (like the original single-seed encryption.js it predates) can only ever
// succeed on a save where a console's two values happen to be equal. Where
// they differ - not a rare case - no seed exists that this search will
// ever find, and it will exhaust the entire 32-bit space and report
// nothing, however long it runs. dcSeedRecovery.js doesn't have this
// limitation, which is why it's tried first rather than being an
// optimization on top of this search.
//
// When it does apply, PSO's "serial number" isn't an arbitrary 32-bit
// value - psotool (https://github.com/p1pkin/psotool, the reference DC
// save tool this project's encryption/checksum layer was already checked
// against) reveals it's generated as the product of 3 specific primes (one
// selecting game version + region, two from two large prime tables), then
// obscured with a fixed per-nibble substitution cipher. Confirmed here by
// reproducing two independently-known-correct seeds exactly via this
// scheme (one from a real Dreamcast save, one from a real serial number a
// user typed into an emulator's BIOS setup) - not a guess.
//
// That means the real search space is tiny compared to the full 2^32:
// PRIME_IDX1_LEN x PRIME_IDX2_LEN x 3 regions x up to 2 versions
// (~53M in the worst case) instead of 4.3B - about 80x smaller. This tries
// that generated candidate space first (parallelized across all cores) and
// only falls back to a blind full-space search if no generated candidate
// matches (e.g. for a save this scheme doesn't apply to).
//
// Checkpoints progress every 15s to <path>.seed-checkpoint.json so a
// killed/crashed/interrupted run can resume close to where it left off.
//
// Usage: node bin/find-dc-seed.js <path-to-vms>

import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { VmsFile } from "../src/vms.js";
import { recoverDcEncryption } from "../src/dcSeedRecovery.js";
import {
  generatePrimes,
  seedForSmartIndex,
  isCandidateSeedCorrect,
  PRIME_MAX,
  NUM_REGIONS,
  NUM_VERSIONS,
  PRIME_IDX1_LEN,
  PRIME_IDX2_LEN,
  SMART_SPACE_SIZE,
  BLIND_SPACE_SIZE,
} from "../src/dcSeedSearch.js";

const THIS_FILE = fileURLToPath(import.meta.url);
const PROGRESS_INTERVAL = 50_000;
const CHECKPOINT_INTERVAL_MS = 15000;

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
  const checkpointPath = `${vmsPath}.seed-checkpoint.json`;

  const bytes = new Uint8Array(readFileSync(vmsPath));
  const vms = new VmsFile(bytes);
  console.log(`Loaded ${vmsPath}: dataSize=${vms.dataSize}, headerChecksumCorrect=${vms.checksumCorrect}`);
  const dataSection = vms.dataSection;

  const recovered = recoverDcEncryption(dataSection);
  if (recovered) {
    console.log(`FOUND seed: ${recovered.round1Seed} = 0x${recovered.round1Seed.toString(16).padStart(8, "0")} (recovered directly, no search needed)`);
    return;
  }
  console.log(
    "Couldn't recover the seed directly - falling back to brute-force search.\n" +
      "Note this can only succeed if this save's two internal seeds happen to be equal (see the file comment above) -\n" +
      "if they're not, this will run to completion and report nothing no matter how long it's given."
  );

  const numWorkers = os.cpus().length;

  let checkpoint = null;
  if (existsSync(checkpointPath)) {
    try {
      const parsed = JSON.parse(readFileSync(checkpointPath, "utf8"));
      if (parsed.numWorkers === numWorkers) checkpoint = parsed;
      else console.log("Checkpoint found but doesn't match this machine's worker count - starting over.");
    } catch {
      console.log("Checkpoint found but unreadable - starting over.");
    }
  }

  runPhase({
    phase: "smart",
    label: `generated-serial-number candidates (${NUM_VERSIONS} versions x ${NUM_REGIONS} regions x ${PRIME_IDX1_LEN} x ${PRIME_IDX2_LEN})`,
    total: SMART_SPACE_SIZE,
    numWorkers,
    dataSection,
    checkpointPath,
    resume: checkpoint?.phase === "smart" ? checkpoint : null,
    onExhausted: () => {
      console.log("\nNo match in the generated serial-number space - falling back to a blind full 32-bit search.");
      runPhase({
        phase: "blind",
        label: "the full 32-bit space",
        total: BLIND_SPACE_SIZE,
        numWorkers,
        dataSection,
        checkpointPath,
        resume: checkpoint?.phase === "blind" ? checkpoint : null,
        onExhausted: () => {
          console.log("\nExhausted the full 32-bit space with no match. This save may use a different scheme.");
          if (existsSync(checkpointPath)) unlinkSync(checkpointPath);
          process.exit(2);
        },
      });
    },
  });
}

// Runs one phase (smart candidate search, or blind full-space fallback)
// across `numWorkers` workers, each responsible for a contiguous slice of
// work indices [0, total). Calls onExhausted() if no worker finds a match.
function runPhase({ phase, label, total, numWorkers, dataSection, checkpointPath, resume, onExhausted }) {
  const chunkSize = Math.ceil(total / numWorkers);
  const chunkStart = (i) => i * chunkSize;
  const chunkEnd = (i) => Math.min(chunkStart(i) + chunkSize, total);

  let found = false;
  const workerPositions = resume?.positions ?? Array.from({ length: numWorkers }, (_, i) => chunkStart(i));
  const alreadyDone = workerPositions.reduce((sum, pos, i) => sum + (pos - chunkStart(i)), 0);
  if (resume) console.log(`Resuming ${phase} phase (${alreadyDone.toLocaleString()} candidates already ruled out).`);
  console.log(`Searching ${label} with ${numWorkers} workers...`);

  const startTime = Date.now();
  const workers = [];
  let doneCount = 0;

  function writeCheckpoint() {
    writeFileSync(checkpointPath, JSON.stringify({ phase, numWorkers, positions: workerPositions }));
  }

  function cleanup() {
    clearInterval(progressTimer);
    clearInterval(checkpointTimer);
    for (const s of ["SIGINT", "SIGTERM"]) process.removeAllListeners(s);
    for (const w of workers) w.terminate();
  }

  const progressTimer = setInterval(() => {
    if (found) return;
    const totalAttempts = workerPositions.reduce((sum, pos, i) => sum + (pos - chunkStart(i)), 0);
    const elapsedSec = (Date.now() - startTime) / 1000;
    const rate = (totalAttempts - alreadyDone) / elapsedSec;
    const remaining = total - totalAttempts;
    const etaMin = rate > 0 ? remaining / rate / 60 : NaN;
    console.log(
      `[${phase}] ${totalAttempts.toLocaleString()} / ${total.toLocaleString()} ` +
        `(${((totalAttempts / total) * 100).toFixed(2)}%) @ ${rate.toFixed(0)}/sec, ETA ${etaMin.toFixed(1)} min`
    );
  }, 15000);

  const checkpointTimer = setInterval(() => {
    if (!found) writeCheckpoint();
  }, CHECKPOINT_INTERVAL_MS);

  for (let i = 0; i < numWorkers; i++) {
    const worker = new Worker(THIS_FILE, {
      workerData: { phase, dataSection, start: workerPositions[i], end: chunkEnd(i), workerIndex: i },
    });
    workers.push(worker);
    worker.on("message", (msg) => {
      if (found) return;
      if (msg.type === "progress") {
        workerPositions[i] = msg.position;
      } else if (msg.type === "found") {
        found = true;
        console.log(`\nFOUND seed: ${msg.seed} = 0x${msg.seed.toString(16).padStart(8, "0")} (${phase} phase)`);
        const totalAttempts = workerPositions.reduce((sum, pos, idx) => sum + (pos - chunkStart(idx)), 0);
        console.log(`(searched ${totalAttempts.toLocaleString()} candidates total, ${((Date.now() - startTime) / 1000).toFixed(0)}s this run)`);
        if (existsSync(checkpointPath)) unlinkSync(checkpointPath);
        cleanup();
        process.exit(0);
      } else if (msg.type === "done") {
        doneCount++;
        if (doneCount === numWorkers && !found) {
          cleanup();
          onExhausted();
        }
      }
    });
  }

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      writeCheckpoint();
      console.log(`\n${signal} received - checkpoint saved to ${checkpointPath}, re-run the same command to resume.`);
      cleanup();
      process.exit(signal === "SIGINT" ? 130 : 0);
    });
  }
}

function runWorker() {
  const { phase, dataSection, start, end, workerIndex } = workerData;
  const data = new Uint8Array(dataSection);

  function tryDecrypt(seed) {
    if (!isCandidateSeedCorrect(data, seed)) return false;
    parentPort.postMessage({ type: "found", seed: seed >>> 0 });
    return true;
  }

  let count = 0;
  function reportProgress(position) {
    count++;
    if (count % PROGRESS_INTERVAL === 0) parentPort.postMessage({ type: "progress", position });
  }

  if (phase === "blind") {
    for (let seed = start; seed < end; seed++) {
      reportProgress(seed);
      if (tryDecrypt(seed)) return;
    }
    parentPort.postMessage({ type: "progress", position: end });
    parentPort.postMessage({ type: "done", workerIndex });
    return;
  }

  const primes = generatePrimes(PRIME_MAX);
  for (let pos = start; pos < end; pos++) {
    reportProgress(pos);
    if (tryDecrypt(seedForSmartIndex(primes, pos))) return;
  }
  parentPort.postMessage({ type: "progress", position: end });
  parentPort.postMessage({ type: "done", workerIndex });
}
