import { generatePrimes, seedForSmartIndex, isCandidateSeedCorrect, PRIME_MAX } from "../src/dcSeedSearch.js";

let dataSection = null;
let primes = null;
let throttlePercent = 100;
let stopRequested = false;
let runToken = 0;

const BATCH_SIZE = 4000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runRange(phase, start, end, token) {
  let pos = start;
  while (pos < end) {
    if (stopRequested || token !== runToken) return;
    const batchEnd = Math.min(pos + BATCH_SIZE, end);
    const t0 = performance.now();
    for (; pos < batchEnd; pos++) {
      const seed = phase === "blind" ? pos : seedForSmartIndex(primes, pos);
      if (isCandidateSeedCorrect(dataSection, seed)) {
        postMessage({ type: "found", seed: seed >>> 0 });
        return;
      }
    }
    const workMs = performance.now() - t0;
    postMessage({ type: "progress", position: pos });
    const pct = Math.min(100, Math.max(1, throttlePercent));
    await sleep(pct >= 100 ? 0 : (workMs * (100 - pct)) / pct);
  }
  postMessage({ type: "done" });
}

onmessage = (e) => {
  const msg = e.data;
  switch (msg.type) {
    case "init":
      dataSection = new Uint8Array(msg.dataSection);
      throttlePercent = msg.throttlePercent ?? 100;
      break;
    case "throttle":
      throttlePercent = msg.percent;
      break;
    case "stop":
      stopRequested = true;
      runToken++;
      break;
    case "run":
      stopRequested = false;
      runToken++;
      if (msg.phase === "smart" && !primes) primes = generatePrimes(PRIME_MAX);
      runRange(msg.phase, msg.start, msg.end, runToken);
      break;
  }
};
