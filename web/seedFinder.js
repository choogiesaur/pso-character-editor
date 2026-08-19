import { VmsFile, VMS_HEADER_SIZE } from "../src/vms.js";
import { VmuImage } from "../src/vmu.js";
import { SMART_SPACE_SIZE, BLIND_SPACE_SIZE } from "../src/dcSeedSearch.js";
import { recoverDcEncryption } from "../src/dcSeedRecovery.js";

const WORKER_COUNT = Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 16));

const dropZone = document.getElementById("drop-zone");
const fileInput = document.getElementById("file-input");
const loadStatusEl = document.getElementById("load-status");
const loadErrorEl = document.getElementById("load-error");
const searchPanel = document.getElementById("search-panel");
const searchPanelHeadingEl = document.getElementById("search-panel-heading");
const workerCountEl = document.getElementById("worker-count");
const throttleSlider = document.getElementById("throttle-slider");
const throttleValueEl = document.getElementById("throttle-value");
const toggleButton = document.getElementById("toggle-button");
const pauseButton = document.getElementById("pause-button");
const progressReadout = document.getElementById("progress-readout");
const progressBar = document.getElementById("progress-bar");
const progressPhaseEl = document.getElementById("progress-phase");
const progressCountEl = document.getElementById("progress-count");
const progressPercentEl = document.getElementById("progress-percent");
const progressRateEl = document.getElementById("progress-rate");
const progressEtaEl = document.getElementById("progress-eta");
const resultPanel = document.getElementById("result-panel");
const resultSeedEl = document.getElementById("result-seed");
const resultNoteEl = document.getElementById("result-note");
const copySeedButton = document.getElementById("copy-seed-button");
const closeTabButton = document.getElementById("close-tab-button");

workerCountEl.textContent = WORKER_COUNT;

let dataSection = null;
let workers = [];
let search = null; // { phase, total, chunkStart, chunkEnd, positions, doneCount, activeMs, segmentStart, found }

// "idle" (no search yet, or fully stopped) / "running" / "paused"
let runState = "idle";

function sniffDcFile(bytes) {
  if (bytes.length === 128 * 1024) {
    try {
      const vmu = new VmuImage(bytes);
      if (vmu.formatMagicOk) {
        const sysFile = vmu.files.find((f) => f.filename === "PSO______SYS");
        if (sysFile) {
          const vms = new VmsFile(sysFile.extract());
          if (vms.numIcons < 8 && vms.dataOffset + vms.dataSize <= vms.raw.length) return vms;
        }
      }
    } catch {
      /* fall through */
    }
  }
  if (bytes.length > VMS_HEADER_SIZE) {
    try {
      const vms = new VmsFile(bytes);
      if (vms.numIcons < 8 && vms.dataOffset + vms.dataSize <= bytes.length) return vms;
    } catch {
      /* fall through */
    }
  }
  return null;
}

function setLoadError(message) {
  loadErrorEl.textContent = message;
  loadErrorEl.hidden = !message;
}

async function loadFile(file) {
  setLoadError("");
  loadStatusEl.textContent = "";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const vms = sniffDcFile(bytes);
  if (!vms) {
    setLoadError(`"${file.name}" doesn't look like a DC .vms character save or a VMU image containing one.`);
    return;
  }
  dataSection = vms.dataSection;
  loadStatusEl.textContent = `Loaded "${file.name}" (${bytes.length.toLocaleString()} bytes).`;
  searchPanel.hidden = true;
  resultPanel.hidden = true;

  // Try working the seed out directly before offering to brute-force it -
  // this succeeds on the great majority of saves, in milliseconds, and
  // unlike a search works even when the console's two internal seeds
  // differ (see src/dcSeedRecovery.js), which no brute-force search ever
  // can.
  const recovered = recoverDcEncryption(dataSection);
  if (recovered) {
    showResult(recovered.round1Seed, { instant: true });
    return;
  }

  searchPanelHeadingEl.textContent = `Search — ${file.name}`;
  searchPanel.hidden = false;
}

dropZone.addEventListener("click", () => fileInput.click());
dropZone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") fileInput.click();
});
dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("dragover");
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");
  if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
});
fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  fileInput.value = "";
  if (file) loadFile(file);
});

throttleSlider.addEventListener("input", () => {
  throttleValueEl.textContent = throttleSlider.value;
  for (const w of workers) w.postMessage({ type: "throttle", percent: Number(throttleSlider.value) });
});

function ensureWorkers() {
  if (workers.length) return;
  for (let i = 0; i < WORKER_COUNT; i++) {
    const w = new Worker(new URL("./seedFinderWorker.js", import.meta.url), { type: "module" });
    w.postMessage({ type: "init", dataSection, throttlePercent: Number(throttleSlider.value) });
    w.onmessage = (e) => onWorkerMessage(i, e.data);
    workers.push(w);
  }
}

function terminateWorkers() {
  for (const w of workers) w.terminate();
  workers = [];
}

function startPhase(phase) {
  const total = phase === "smart" ? SMART_SPACE_SIZE : BLIND_SPACE_SIZE;
  const chunkSize = Math.ceil(total / WORKER_COUNT);
  const chunkStart = (i) => i * chunkSize;
  const chunkEnd = (i) => Math.min(chunkStart(i) + chunkSize, total);
  search = {
    phase,
    total,
    positions: Array.from({ length: WORKER_COUNT }, (_, i) => chunkStart(i)),
    chunkStart,
    chunkEnd,
    doneCount: 0,
    activeMs: 0,
    segmentStart: performance.now(),
    found: false,
  };
  progressReadout.hidden = false;
  for (let i = 0; i < WORKER_COUNT; i++) {
    workers[i].postMessage({ type: "run", phase, start: chunkStart(i), end: chunkEnd(i) });
  }
  updateProgressUI();
}

function onWorkerMessage(i, msg) {
  if (!search || search.found) return;
  if (msg.type === "progress") {
    search.positions[i] = msg.position;
  } else if (msg.type === "found") {
    search.found = true;
    for (const w of workers) w.postMessage({ type: "stop" });
    showResult(msg.seed);
  } else if (msg.type === "done") {
    search.doneCount++;
    if (search.doneCount === WORKER_COUNT) {
      if (search.phase === "smart") {
        startPhase("blind");
      } else {
        progressPhaseEl.textContent = "Exhausted the full 32-bit space with no match — this save may use a different scheme.";
        goIdle();
      }
    }
  }
}

let progressTimer = null;
function activeElapsedMs() {
  if (!search) return 0;
  return search.activeMs + (runState === "running" ? performance.now() - search.segmentStart : 0);
}

function updateProgressUI() {
  if (!search) return;
  const totalAttempts = search.positions.reduce((sum, pos, i) => sum + (pos - search.chunkStart(i)), 0);
  const elapsedSec = activeElapsedMs() / 1000;
  const rate = elapsedSec > 0 ? totalAttempts / elapsedSec : 0;
  const remaining = search.total - totalAttempts;
  const etaSec = rate > 0 ? remaining / rate : NaN;
  const phaseLabel = search.phase === "smart" ? "Trying generated serial-number candidates" : "Blind full 32-bit search";
  progressPhaseEl.textContent = runState === "paused" ? `${phaseLabel} (paused)` : phaseLabel;
  progressCountEl.textContent = `${totalAttempts.toLocaleString()} / ${search.total.toLocaleString()}`;
  const pct = (totalAttempts / search.total) * 100;
  progressPercentEl.textContent = pct.toFixed(2);
  progressBar.value = Math.round(pct * 10);
  progressRateEl.textContent = runState === "paused" ? "—" : Math.round(rate).toLocaleString();
  progressEtaEl.textContent = runState === "paused" ? "—" : Number.isFinite(etaSec) ? formatEta(etaSec) : "…";
}

function formatEta(sec) {
  if (sec < 60) return `${Math.ceil(sec)}s`;
  if (sec < 3600) return `${Math.ceil(sec / 60)} min`;
  return `${(sec / 3600).toFixed(1)} hr`;
}

// ---------- start / pause / stop ----------

function setRunState(next) {
  runState = next;
  toggleButton.textContent = next === "idle" ? "Start search" : "Stop";
  pauseButton.disabled = next === "idle";
  pauseButton.textContent = next === "paused" ? "Resume" : "Pause";
  if (next === "running") {
    if (!progressTimer) progressTimer = setInterval(updateProgressUI, 500);
  } else if (progressTimer) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
}

function goIdle() {
  setRunState("idle");
}

toggleButton.addEventListener("click", () => {
  if (runState === "idle") {
    if (!dataSection) return;
    resultPanel.hidden = true;
    ensureWorkers();
    setRunState("running");
    startPhase("smart");
  } else {
    for (const w of workers) w.postMessage({ type: "stop" });
    terminateWorkers();
    search = null;
    goIdle();
    progressReadout.hidden = true;
  }
});

pauseButton.addEventListener("click", () => {
  if (!search) return;
  if (runState === "running") {
    search.activeMs += performance.now() - search.segmentStart;
    for (const w of workers) w.postMessage({ type: "stop" });
    setRunState("paused");
    updateProgressUI();
  } else if (runState === "paused") {
    search.segmentStart = performance.now();
    for (let i = 0; i < WORKER_COUNT; i++) {
      const start = search.positions[i];
      const end = search.chunkEnd(i);
      if (start < end) workers[i].postMessage({ type: "run", phase: search.phase, start, end });
    }
    setRunState("running");
  }
});

function showResult(seed, { instant = false } = {}) {
  goIdle();
  progressReadout.hidden = true;
  const hex = seed.toString(16).padStart(8, "0").toUpperCase();
  resultSeedEl.textContent = `0x${hex}`;
  resultNoteEl.textContent = instant
    ? "Recovered directly from the save's own data — no search needed."
    : "Found by brute-force search.";
  resultPanel.hidden = false;
}

copySeedButton.addEventListener("click", () => {
  navigator.clipboard.writeText(resultSeedEl.textContent);
});

closeTabButton.addEventListener("click", () => window.close());

// Closing the tab mid-search throws away all progress - warn before that
// happens, whether closed via the tab's own close control or the button
// above (window.close() runs through the same beforeunload sequence).
// Most browsers (Chrome, Firefox, Safari) ignore this custom text and show
// their own fixed generic prompt instead, as a long-standing anti-abuse
// measure - this string is still set properly for the browsers/embedders
// that do show it.
window.addEventListener("beforeunload", (e) => {
  if (runState === "idle") return;
  e.preventDefault();
  e.returnValue =
    "A DC seed search is running and hasn't found a result yet. Leaving this tab now will lose all search progress.";
});
