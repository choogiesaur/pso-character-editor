import { GciFile, GciDataType, GCI_HEADER_SIZE } from "../src/gci.js";
import { VmsFile, VMS_HEADER_SIZE } from "../src/vms.js";
import { seedFromSystemFile, openGciCharacterFile, saveGciCharacterFile } from "../src/gcSaveEditor.js";
import { recoverDcEncryption, solveShuffleTableForSeed } from "../src/dcSeedRecovery.js";
import { CHAR_CLASS_NAMES, SECTION_ID_NAMES } from "../src/gcCharacter.js";
import { ExportGame } from "../src/exportFile.js";
import { addSaveHint, downloadBytes } from "./download.js";
import { bankActions, inventoryActions, renderSlotActions } from "./slotActions.js";
import { renderMaterials, renderTechniques, renderAppearance, renderMessages } from "./characterSections.js";
import { renderProgress } from "./progressSection.js";
import { DcCharacterView } from "../src/dcCharacter.js";
import { VmuImage } from "../src/vmu.js";
import { decryptFixedSizeSection, encryptFixedSizeSection } from "../src/encryption.js";
import { loadItemNames, loadDcItemNames, decoratedItemName, ambiguousNameHexes, ambiguousNameSuffix } from "./itemSearch.js";
import { openItemEditor } from "./itemEditor.js";
import { experienceForLevel, levelForExperience } from "../src/levelExp.js";
import { applyExpectedStats } from "../src/levelStats.js";
import { WeaponDetailsView, UnitDetailsView, maxToolStackSize, TechDiskDetailsView, techDiskDescription } from "../src/itemDetails.js";
import { describeItemDetails } from "./itemDetailsSummary.js";
import { replaceSaveOnCard } from "../src/gcCardSaves.js";
import { scanMemoryCard, describeMemoryCard, noSaveMessage, memoryCardPicker, editedCardName } from "./memoryCard.js";

const state = {
  loadedFiles: [], // { name, bytes, sniff }
  gc: null, // { gci, decryptedData, round1Seed, characterFile, sourceFileName, cardSource, selectedSlot, selectedSection }
  dc: null, // { vms, decryptedData, round1Seed, sourceFileName }
  itemNames: null,
  ambiguousItemHexes: null,
  dcItemNames: null,
  expTable: null,
  levelStats: null, // GameCube base stats per class and level (see src/levelStats.js)
  adjustStatsWithLevel: true,
  itemStats: null, // GameCube item stats (see src/itemDefaults.js)
};

loadItemNames().then((m) => {
  state.itemNames = m;
  state.ambiguousItemHexes = ambiguousNameHexes(m);
  if (state.gc && (state.gc.selectedSection === "inventory" || state.gc.selectedSection === "bank")) {
    renderSectionContent();
  }
  if (state.dc && (state.dc.selectedSection === "inventory" || state.dc.selectedSection === "bank")) {
    renderDcSectionContent();
  }
});

// Loaded separately from the main (GC) item names - only used to label
// which GC items don't exist on DC in the picker (see isGcExclusive).
loadDcItemNames().then((m) => {
  state.dcItemNames = m;
});

fetch("./data/exp-table.json")
  .then((r) => r.json())
  .then((t) => {
    state.expTable = t;
    if (state.gc && state.gc.selectedSection === "details") {
      renderSectionContent();
    }
    if (state.dc && state.dc.selectedSection === "details") {
      renderDcSectionContent();
    }
  });

fetch("./data/level-stats-gc.json")
  .then((r) => (r.ok ? r.json() : null))
  .then((t) => {
    state.levelStats = t;
    if (t && state.gc && state.gc.selectedSection === "details") renderSectionContent();
  });

fetch("./data/item-stats-gc.json")
  .then((r) => (r.ok ? r.json() : null))
  .then((t) => (state.itemStats = t));

// Re-renders whichever platform's editor is currently showing - used by
// helpers (item row actions, level/experience inputs) shared between the GC
// and DC Details/Inventory tabs, which don't know on their own which
// platform is active.
function refreshCurrentSection() {
  if (state.gc) renderSectionContent();
  else if (state.dc) renderDcSectionContent();
}

const currentGame = () => (state.gc ? ExportGame.EP12 : ExportGame.DC);

// ---------- generic helpers ----------

function parseHexSeed(str) {
  const clean = (str || "").trim().replace(/^0x/i, "");
  if (!/^[0-9a-f]{1,8}$/i.test(clean)) return null;
  return parseInt(clean, 16) >>> 0;
}

// ---------- file loading / auto-detection ----------

function sniffBytes(bytes) {
  const card = scanMemoryCard(bytes, GciDataType.CHARACTER);
  if (card) return { platform: "gc-card", card };
  if (bytes.length === 128 * 1024) {
    try {
      const vmu = new VmuImage(bytes);
      if (vmu.formatMagicOk) {
        const sysFile = vmu.files.find((f) => f.filename === "PSO______SYS");
        if (sysFile) {
          const vms = new VmsFile(sysFile.extract());
          if (vms.numIcons < 8 && vms.dataOffset + vms.dataSize <= vms.raw.length) {
            return { platform: "dc", vms, vmuSource: { imageBytes: bytes, filename: sysFile.filename } };
          }
        }
      }
    } catch {
      /* fall through */
    }
  }
  if (bytes.length > GCI_HEADER_SIZE) {
    const dev = String.fromCharCode(bytes[4], bytes[5]);
    if (dev === "8P") {
      try {
        return { platform: "gc", gci: new GciFile(bytes) };
      } catch {
        /* fall through */
      }
    }
  }
  if (bytes.length > VMS_HEADER_SIZE) {
    try {
      const vms = new VmsFile(bytes);
      if (vms.numIcons < 8 && vms.dataOffset + vms.dataSize <= bytes.length) {
        return { platform: "dc", vms };
      }
    } catch {
      /* fall through */
    }
  }
  return { platform: "unknown" };
}

function describeSniff(entry) {
  const { sniff } = entry;
  if (sniff.platform === "gc-card") return describeMemoryCard(sniff.card);
  if (sniff.platform === "gc") {
    switch (sniff.gci.dataType) {
      case GciDataType.SYSTEM:
        return "GameCube system file";
      case GciDataType.CHARACTER:
        return "GameCube character file (Episode I & II)";
      case GciDataType.EP3_CHARACTER:
        return "GameCube Episode III character file — not supported yet";
      case GciDataType.GUILD_CARD:
        return "GameCube guild card file — no editor for this yet";
      default:
        return "Unrecognized GameCube-shaped file";
    }
  }
  if (sniff.platform === "dc") {
    return sniff.vmuSource ? "Dreamcast VMU image (PSO save found)" : "Dreamcast save file (.vms)";
  }
  return "Unrecognized file format";
}

// Two drop zones (GC/DC) purely for organization - which column a file
// lands in never gates what happens to it. Detection is still 100% content-
// based (see sniffBytes), so a file dropped into the "wrong" column still
// loads correctly; the zone is only used as a fallback grouping hint for
// rendering the loaded-files list when a file's platform can't be
// determined from its contents at all.
const gcDropZone = document.getElementById("gc-drop-zone");
const gcFileInput = document.getElementById("gc-file-input");
const gcLoadedFilesList = document.getElementById("gc-loaded-files-list");
const dcDropZone = document.getElementById("dc-drop-zone");
const dcFileInput = document.getElementById("dc-file-input");
const dcLoadedFilesList = document.getElementById("dc-loaded-files-list");
const clearFilesButton = document.getElementById("clear-files-button");
const seedRow = document.getElementById("seed-row");
const seedInput = document.getElementById("seed-override");
const statusEl = document.getElementById("load-status");
const errorEl = document.getElementById("load-error");

function wireDropZone(zoneEl, inputEl, zone) {
  zoneEl.addEventListener("click", (e) => {
    // Once the zone has files loaded, its own loaded-files list (Remove
    // buttons) lives inside this same element - without this check, a
    // click on "Remove" would bubble up and also reopen the file picker.
    if (e.target.closest(".loaded-files")) return;
    inputEl.click();
  });
  zoneEl.addEventListener("keydown", (e) => {
    if (e.target !== zoneEl) return;
    if (e.key === "Enter" || e.key === " ") inputEl.click();
  });
  zoneEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    zoneEl.classList.add("dragover");
  });
  zoneEl.addEventListener("dragleave", () => zoneEl.classList.remove("dragover"));
  zoneEl.addEventListener("drop", (e) => {
    e.preventDefault();
    zoneEl.classList.remove("dragover");
    addFiles(Array.from(e.dataTransfer.files), zone);
  });
  inputEl.addEventListener("change", () => {
    // Snapshot into a plain array before clearing input.value: in at least
    // some engines, resetting .value invalidates the live FileList that was
    // already handed off, which would silently truncate an in-flight
    // multi-file async loop to just the first file.
    const files = Array.from(inputEl.files);
    inputEl.value = "";
    addFiles(files, zone);
  });
}
wireDropZone(gcDropZone, gcFileInput, "gc");
wireDropZone(dcDropZone, dcFileInput, "dc");
seedInput.addEventListener("input", () => tryAutoLoad());

clearFilesButton.addEventListener("click", () => {
  if (state.loadedFiles.length === 0) return;
  const confirmed = confirm(
    "Clear all loaded files? Any edits you haven't downloaded yet will be lost - this cannot be undone."
  );
  if (!confirmed) return;
  state.loadedFiles = [];
  state.gc = null;
  state.dc = null;
  gcEditorEl.hidden = true;
  dcEditorEl.hidden = true;
  seedInput.value = "";
  renderLoadedFiles();
  tryAutoLoad();
});

// What "slot" a file occupies - used to decide whether a new drop replaces
// an already-loaded file or sits alongside it. GC system and character
// files are separate slots (you're meant to drop both together, one
// shouldn't evict the other); everything else is a single slot per column,
// since only one DC save (or one not-yet-classified GC file) makes sense
// loaded at a time. A memory card image supplies both GC files itself, so it
// has its own slot that conflicts with the loose-file ones (see
// slotsConflict).
function slotKeyFor(sniff, zone) {
  if (sniff.platform === "gc-card") return "gc-card";
  if (sniff.platform === "gc") {
    if (sniff.gci.dataType === GciDataType.SYSTEM) return "gc-system";
    if (sniff.gci.dataType === GciDataType.CHARACTER) return "gc-character";
    return "gc-other";
  }
  if (sniff.platform === "dc") return "dc";
  return zone === "dc" ? "dc-other" : "gc-other";
}

function slotsConflict(a, b) {
  if (a === b) return true;
  const other = a === "gc-card" ? b : b === "gc-card" ? a : null;
  return other === "gc-system" || other === "gc-character";
}

async function addFiles(fileList, zone) {
  for (const file of fileList) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniff = sniffBytes(bytes);
    const key = slotKeyFor(sniff, zone);
    const replaced = state.loadedFiles.filter((f) => slotsConflict(slotKeyFor(f.sniff, f.zone), key));
    if (replaced.length > 0) {
      const names = replaced.map((f) => `"${f.name}"`).join(" and ");
      const confirmed = confirm(`Replace ${names} with "${file.name}"? Any edits you haven't downloaded yet will be lost.`);
      if (!confirmed) continue;
      state.loadedFiles = state.loadedFiles.filter((f) => !replaced.includes(f));
    }
    state.loadedFiles.push({ name: file.name, bytes, sniff, zone });
  }
  renderLoadedFiles();
  tryAutoLoad();
}

function removeFile(index) {
  state.loadedFiles.splice(index, 1);
  renderLoadedFiles();
  tryAutoLoad();
}

// sniff.platform is the source of truth when known (a DC file dropped into
// the GC column still shows up under Dreamcast); entry.zone (which column's
// drop zone/file input it came through) is only a fallback for files that
// couldn't be identified from their contents at all.
function loadedFileListFor(entry) {
  if (entry.sniff.platform === "gc" || entry.sniff.platform === "gc-card") return gcLoadedFilesList;
  if (entry.sniff.platform === "dc") return dcLoadedFilesList;
  return entry.zone === "dc" ? dcLoadedFilesList : gcLoadedFilesList;
}

function renderLoadedFiles() {
  gcLoadedFilesList.innerHTML = "";
  dcLoadedFilesList.innerHTML = "";
  state.loadedFiles.forEach((entry, i) => {
    const row = document.createElement("div");
    row.className = "loaded-file";
    const label = document.createElement("span");
    label.textContent = `${entry.name} — ${describeSniff(entry)}`;
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "secondary";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      removeFile(i);
    });
    row.append(label);
    const picker = entry.sniff.card && memoryCardPicker(entry.sniff.card, tryAutoLoad);
    if (picker) row.append(picker);
    row.append(removeBtn);
    loadedFileListFor(entry).appendChild(row);
  });
  gcDropZone.classList.toggle("has-files", gcLoadedFilesList.children.length > 0);
  dcDropZone.classList.toggle("has-files", dcLoadedFilesList.children.length > 0);
}

function tryAutoLoad() {
  errorEl.textContent = "";
  statusEl.textContent = "";

  const gcSystem = state.loadedFiles.find((f) => f.sniff.platform === "gc" && f.sniff.gci.dataType === GciDataType.SYSTEM);
  const gcCharacter = state.loadedFiles.find((f) => f.sniff.platform === "gc" && f.sniff.gci.dataType === GciDataType.CHARACTER);
  const dcFile = state.loadedFiles.find((f) => f.sniff.platform === "dc");
  const seedOverride = parseHexSeed(seedInput.value);

  const cardFile = state.loadedFiles.find((f) => f.sniff.platform === "gc-card");
  const cardSave = cardFile?.sniff.card.saves[cardFile.sniff.card.selected];

  seedRow.hidden = !((gcCharacter && !gcSystem) || (cardSave && cardSave.seed === null) || dcFile);

  if (cardFile) {
    try {
      if (!cardSave) throw new Error(noSaveMessage(cardFile.sniff.card));
      const seed = cardSave.seed ?? seedOverride;
      if (seed === null) {
        throw new Error(`Found ${cardSave.filename}, but no system file on this card decrypts it — enter its seed to continue.`);
      }
      loadGcCharacter(cardSave.bytes, seed, cardFile.name, { imageBytes: cardFile.bytes, save: cardSave });
      statusEl.textContent = `Loaded ${cardSave.filename} from the memory card. The download is the whole card, with only this save changed.`;
    } catch (e) {
      errorEl.textContent = e.message;
      state.gc = null;
      gcEditorEl.hidden = true;
    }
    return;
  }

  if (gcCharacter) {
    const seed = gcSystem ? seedFromSystemFile(gcSystem.bytes) : seedOverride;
    if (seed === null) {
      statusEl.textContent = "Character file loaded — add its system file, or enter the seed above, to decrypt.";
      return;
    }
    try {
      loadGcCharacter(gcCharacter.bytes, seed, gcCharacter.name);
    } catch (e) {
      errorEl.textContent = e.message;
      state.gc = null;
      gcEditorEl.hidden = true;
    }
    return;
  }

  if (dcFile) {
    // Dreamcast saves carry everything needed to decrypt themselves, so don't
    // ask for a seed: recover it from the file. This is also the only way to
    // open a save whose shuffle seed differs from its keystream seed, where no
    // seed the user could type would be enough (see src/dcSeedRecovery.js).
    //
    // A manually-entered seed still goes through solveShuffleTableForSeed
    // rather than the old single-seed decrypt: a typed seed is exactly a
    // console's round1Seed (e.g. from a brute-force search), and assuming it
    // also equals the shuffle seed would only work by coincidence.
    let round1Seed;
    let shuffleTables;
    if (seedOverride === null) {
      const recovered = recoverDcEncryption(dcFile.sniff.vms.dataSection);
      if (recovered === null) {
        statusEl.textContent =
          "Dreamcast save loaded, but its seed couldn't be recovered automatically — enter it above to decrypt.";
        return;
      }
      ({ round1Seed, shuffleTables } = recovered);
    } else {
      const solved = solveShuffleTableForSeed(dcFile.sniff.vms.dataSection, seedOverride);
      if (solved === null) {
        errorEl.textContent = "That seed doesn't decrypt this save (checksum mismatch) — double-check it.";
        return;
      }
      round1Seed = seedOverride;
      shuffleTables = solved.shuffleTables;
    }
    try {
      loadDcCharacter(dcFile.sniff.vms, round1Seed, dcFile.name, dcFile.sniff.vmuSource, shuffleTables);
    } catch (e) {
      errorEl.textContent = e.message;
      state.dc = null;
      dcEditorEl.hidden = true;
    }
    return;
  }

  if (state.loadedFiles.length > 0) {
    statusEl.textContent = "No character or Dreamcast save file recognized among the loaded files yet.";
  }
}

// ---------- GameCube editor ----------

const gcEditorEl = document.getElementById("gc-editor");
const dcEditorEl = document.getElementById("dc-editor");

// cardSource is { imageBytes, save } when the file came off a memory card
// image, which is then what gets downloaded.
function loadGcCharacter(bytes, seed, sourceFileName, cardSource = null) {
  const { gci, decryptedData, characterFile } = openGciCharacterFile(bytes, seed);
  state.gc = {
    gci,
    decryptedData,
    round1Seed: seed,
    characterFile,
    sourceFileName,
    cardSource,
    selectedSlot: Math.max(characterFile.characters.findIndex((c) => !c.isEmpty), 0),
    selectedSection: "details",
  };
  state.dc = null;
  dcEditorEl.hidden = true;
  gcEditorEl.hidden = false;
  document.getElementById("gc-download-button").textContent = cardSource ? "Download edited memory card" : "Download edited .gci";
  document.querySelectorAll("#section-tabs .vtab").forEach((b) => b.classList.toggle("active", b.dataset.section === "details"));
  renderCharTabs();
  renderSectionContent();
}

function renderCharTabs() {
  const container = document.getElementById("char-tabs");
  container.innerHTML = "";
  state.gc.characterFile.characters.forEach((c, i) => {
    const btn = document.createElement("button");
    btn.className = "char-tab" + (i === state.gc.selectedSlot ? " active" : "") + (c.isEmpty ? " empty" : "");
    btn.textContent = c.isEmpty ? `Slot ${i + 1}` : c.name.text ?? `Slot ${i + 1}`;
    btn.addEventListener("click", () => {
      state.gc.selectedSlot = i;
      renderCharTabs();
      renderSectionContent();
    });
    container.appendChild(btn);
  });

  const character = state.gc.characterFile.characters[state.gc.selectedSlot];
  renderSlotActions(document.getElementById("slot-actions"), {
    game: ExportGame.EP12,
    character,
    slot: state.gc.selectedSlot,
    onImported: () => {
      renderCharTabs();
      renderSectionContent();
    },
  });
}

for (const btn of document.querySelectorAll("#section-tabs .vtab")) {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#section-tabs .vtab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.gc.selectedSection = btn.dataset.section;
    renderSectionContent();
  });
}

function renderSectionContent() {
  const container = document.getElementById("section-content");
  container.innerHTML = "";
  const c = state.gc.characterFile.characters[state.gc.selectedSlot];

  if (c.isEmpty) {
    const note = document.createElement("p");
    note.className = "hint warning";
    note.textContent = "This slot is empty. Import a character to fill it — the fields below aren't meaningful until then.";
    container.appendChild(note);
  }

  switch (state.gc.selectedSection) {
    case "inventory":
      container.appendChild(renderInventory(c));
      break;
    case "bank":
      container.appendChild(renderBank(c));
      break;
    case "progress":
      container.appendChild(renderProgress(c, renderSectionContent));
      break;
    default:
      container.appendChild(renderDetails(c));
  }
}

function field(label, input) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const l = document.createElement("label");
  l.textContent = label;
  wrap.appendChild(l);
  wrap.appendChild(input);
  return wrap;
}

function numberInput(value, onChange, opts = {}) {
  const input = document.createElement("input");
  input.type = "number";
  input.value = value;
  if (opts.min !== undefined) input.min = opts.min;
  if (opts.max !== undefined) input.max = opts.max;
  input.addEventListener("change", () => onChange(Number(input.value)));
  return input;
}

function textInput(value, onChange, maxLength) {
  const input = document.createElement("input");
  input.type = "text";
  input.value = value ?? "";
  if (maxLength) input.maxLength = maxLength;
  input.addEventListener("change", () => onChange(input.value));
  return input;
}

function selectInput(value, options, onChange) {
  const select = document.createElement("select");
  options.forEach((label, i) => {
    const opt = document.createElement("option");
    opt.value = i;
    opt.textContent = `${i}: ${label}`;
    if (i === value) opt.selected = true;
    select.appendChild(opt);
  });
  select.addEventListener("change", () => onChange(Number(select.value)));
  return select;
}

function renderDetails(c) {
  const wrap = document.createElement("div");

  const basics = document.createElement("div");
  basics.className = "field-grid";
  basics.appendChild(field("Name", textInput(c.name.text ?? "", (v) => (c.name = v), 16)));
  basics.appendChild(field("Class", selectInput(c.disp.visual.charClass, CHAR_CLASS_NAMES, (v) => { c.disp.visual.changeClass(v); updateStatsForClassAndLevel(c); renderSectionContent(); })));
  basics.appendChild(field("Section ID", selectInput(c.disp.visual.sectionId, SECTION_ID_NAMES, (v) => (c.disp.visual.sectionId = v))));
  basics.appendChild(field("Meseta", numberInput(c.meseta, (v) => (c.meseta = v), { min: 0, max: 999999 })));
  basics.appendChild(field("Play time (seconds)", numberInput(c.playTimeSeconds, (v) => (c.playTimeSeconds = v), { min: 0 })));
  basics.appendChild(field("Death count", numberInput(c.deathCount, (v) => (c.deathCount = v), { min: 0 })));
  wrap.appendChild(basics);

  wrap.appendChild(renderLevelExperience(c, renderSectionContent));
  wrap.appendChild(renderStatsFieldset(c));
  wrap.appendChild(renderMaterials(c, renderSectionContent));
  wrap.appendChild(renderTechniques(c));
  wrap.appendChild(renderAppearance(c));
  wrap.appendChild(renderGuildCardFieldset(c));
  wrap.appendChild(renderMessages(c));

  return wrap;
}

// Shared between the GC and DC Details tabs - both platforms' character
// structs use the same CharacterStatsT/guild-card-number layout under the
// hood (see CharacterStatsView/DcGuildCardView vs. GuildCardView), just at
// different offsets and endianness, which the view classes already hide.
function renderStatsFieldset(c) {
  const statsFieldset = document.createElement("fieldset");
  const statsLegend = document.createElement("legend");
  statsLegend.textContent = "Stats";
  statsFieldset.appendChild(statsLegend);
  const statsGrid = document.createElement("div");
  statsGrid.className = "field-grid";
  for (const stat of ["atp", "mst", "evp", "hp", "dfp", "ata", "lck"]) {
    statsGrid.appendChild(
      field(stat === "ata" ? "ATA (in tenths)" : stat.toUpperCase(), numberInput(c.disp.stats[stat], (v) => (c.disp.stats[stat] = v), { min: 0, max: 9999 }))
    );
  }
  statsFieldset.appendChild(statsGrid);
  return statsFieldset;
}

function renderGuildCardFieldset(c) {
  const gcFieldset = document.createElement("fieldset");
  const gcLegend = document.createElement("legend");
  gcLegend.textContent = "Guild card";
  gcFieldset.appendChild(gcLegend);
  const gcGrid = document.createElement("div");
  gcGrid.className = "field-grid";
  gcGrid.appendChild(field("Guild card number", numberInput(c.guildCard.guildCardNumber, (v) => (c.guildCard.guildCardNumber = v))));
  gcFieldset.appendChild(gcGrid);
  return gcFieldset;
}

// GameCube only, and only while the checkbox in the level section is ticked.
function updateStatsForClassAndLevel(c) {
  if (state.gc && state.levelStats && state.adjustStatsWithLevel) applyExpectedStats(state.levelStats, c);
}

// Level and experience are tied together: PSO's level-up requirements come
// from a fixed, class-independent table (see src/levelExp.js), so changing
// one should update the other rather than let them drift into a combination
// the game itself could never produce. Changing level snaps experience to
// that level's minimum; changing experience recomputes the level the game
// would consider you at.
function renderLevelExperience(c, rerender) {
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = "Level & experience";
  fieldset.appendChild(legend);

  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = state.expTable
    ? "These are linked: changing level snaps experience to that level's minimum, and changing experience recomputes the level."
    : "Loading the level/experience table…";
  fieldset.appendChild(hint);

  // Dreamcast characters are left out: the stat table is the GameCube's.
  const canAdjustStats = state.levelStats !== null && state.gc !== null;
  const setLevel = (level) => {
    c.level = level;
    updateStatsForClassAndLevel(c);
  };

  const grid = document.createElement("div");
  grid.className = "field-grid";

  const levelInput = numberInput(
    c.level,
    (v) => {
      v = Math.max(0, Math.min(199, Math.trunc(v) || 0));
      setLevel(v);
      if (state.expTable) c.disp.experience = experienceForLevel(state.expTable, v);
      rerender();
    },
    { min: 0, max: 199 }
  );
  grid.appendChild(field("Level (stored 0-indexed)", levelInput));

  const expInput = numberInput(
    c.disp.experience,
    (v) => {
      v = Math.max(0, Math.trunc(v) || 0);
      c.disp.experience = v;
      if (state.expTable) setLevel(levelForExperience(state.expTable, v));
      rerender();
    },
    { min: 0 }
  );
  grid.appendChild(field("Experience", expInput));

  fieldset.appendChild(grid);

  if (canAdjustStats) {
    const label = document.createElement("label");
    label.className = "hint";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.adjustStatsWithLevel;
    checkbox.addEventListener("change", () => (state.adjustStatsWithLevel = checkbox.checked));
    label.append(checkbox, " When class, level or experience changes, set the stats to match (class base + materials; replaces hand-edited stats)");
    fieldset.appendChild(label);
  }
  return fieldset;
}

// All 30 slots are always shown - no "how many" input. Which slots count as
// items is driven by each slot's own present flag (set via "Edit item…",
// cleared via "Clear"); the actual stored count gets (re)computed from that
// automatically at download time (see compactInventoryAndBank below), since
// the game requires items packed contiguously from slot 0 and there's no
// sane single number to show while the UI allows filling any slot directly.
// Only occupied slots get a row - the rest is spare capacity, reached
// through the "+ Add item…" button instead of scrolling past dozens of
// blank rows in a fixed 30/200-row table. Picking an item in the dialog is
// what actually marks the slot present (see itemEditor.js's selectItem);
// canceling without picking one leaves it untouched.
function addItemButton(allSlots, c) {
  const freeSlot = allSlots.find((s) => !s.present);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "secondary add-item-button";
  btn.textContent = freeSlot ? "+ Add item…" : `Full (${allSlots.length}/${allSlots.length})`;
  btn.disabled = !freeSlot || !state.itemNames;
  if (freeSlot) {
    btn.addEventListener("click", () => {
      openItemEditor(freeSlot, state.itemNames, state.dcItemNames, () => refreshCurrentSection(), !!state.dc, state.itemStats);
    });
  }
  return btn;
}

function renderInventory(c) {
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  const allSlots = c.inventory.items;
  const presentSlots = allSlots.filter((s) => s.present);
  legend.textContent = `Inventory (${presentSlots.length}/${allSlots.length} items)`;
  fieldset.appendChild(legend);
  fieldset.appendChild(inventoryActions({ game: currentGame(), character: c, onImported: refreshCurrentSection }));

  const table = document.createElement("table");
  table.className = "items";
  table.innerHTML =
    '<thead><tr><th>#</th><th class="row-actions-header"></th><th>Equipped</th><th>Amount</th><th>Type</th><th>Item</th><th>Details</th><th>Meseta</th></tr></thead>';
  const tbody = document.createElement("tbody");
  presentSlots.forEach((slot, i) => {
    tbody.appendChild(itemRow(i, slot, true, c));
  });
  table.appendChild(tbody);
  fieldset.appendChild(table);
  fieldset.appendChild(addItemButton(allSlots, c));
  return fieldset;
}

function renderBank(c) {
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  const allSlots = c.bank.items;
  const presentSlots = allSlots.filter((s) => s.present);
  legend.textContent = `Bank (${presentSlots.length}/${allSlots.length} items)`;
  fieldset.appendChild(legend);
  fieldset.appendChild(bankActions({ game: currentGame(), character: c, onImported: refreshCurrentSection }));

  const grid = document.createElement("div");
  grid.className = "field-grid";
  grid.appendChild(field("Bank meseta", numberInput(c.bank.meseta, (v) => (c.bank.meseta = v), { min: 0, max: 999999 })));
  fieldset.appendChild(grid);

  const table = document.createElement("table");
  table.className = "items";
  table.innerHTML =
    '<thead><tr><th>#</th><th class="row-actions-header"></th><th>Amount</th><th>Type</th><th>Item</th><th>Details</th></tr></thead>';
  const tbody = document.createElement("tbody");
  presentSlots.forEach((slot, i) => {
    tbody.appendChild(itemRow(i, slot, false, c));
  });
  table.appendChild(tbody);
  fieldset.appendChild(table);
  fieldset.appendChild(addItemButton(allSlots, c));
  return fieldset;
}

// The base item name (from the name table) plus, for S-rank weapons, their
// player-given custom name - otherwise a weapon like "TWIN" shows the same
// generic name everywhere and the thing that actually distinguishes one
// S-rank weapon from another (what the player typed in) is invisible until
// you open the item editor. For the handful of non-S-rank items that share
// a name with no other distinguishing field (see ambiguousNameHexes - e.g.
// GC's own table names 6 different shields "Barrier" and all 6 AGITO
// variants just "AGITO"), append a real documented label when one's known
// (see AMBIGUOUS_NAME_LABELS) or the item's own hex ID otherwise, so the row
// doesn't quietly claim to be one specific thing when it might be several.
// Tech disks are a similar case but with a real fix available: the raw name
// table has one single generic "<TECH-DISK>" row for all of them, so this
// decodes the actual technique/level from the item's own instance data
// instead (see TechDiskDetailsView).
// DC's real item catalog has diverged from GC's in places (e.g. "Hit
// Material" only exists pre-GC, which shifts every Material hex after it),
// so a DC item's raw hex can collide with an unrelated GC entry - always
// look DC items up in the DC-era table, not GC's, or they can silently
// resolve to the wrong name instead of just being unrecognized.
function displayNameForSlot(slot) {
  if (!slot.present) return "(empty)";
  const table = state.dc ? state.dcItemNames : state.itemNames;
  if (!table) return "loading item names…";
  const hex = slot.data.primaryIdentifierHex;
  if (slot.data.isTechDisk) {
    return techDiskDescription(new TechDiskDetailsView(slot.data.buf.bytes, slot.data.o));
  }
  const baseName = table.get(hex) ?? `(unrecognized: ${hex})`;
  let name = baseName;
  if (slot.data.category === 0x00) {
    const weapon = new WeaponDetailsView(slot.data.buf.bytes, slot.data.o);
    name = decoratedItemName(baseName, { isSRank: weapon.isSRank, customName: weapon.customName });
  }
  return !state.dc && state.ambiguousItemHexes?.has(hex) ? `${name}${ambiguousNameSuffix(hex)}` : name;
}

// Only tools stack past 1, and different tool types cap at different sizes
// (see maxToolStackSize) - everything else is inherently a single item, so
// there's nothing to edit.
function maxAmountForSlot(slot) {
  return slot.data.category === 0x03 ? maxToolStackSize(slot.data.type) : 1;
}

// Which mutually-exclusive equip slot (if any) an inventory item competes
// for - mirrors newserv's ItemData::default_equip_slot() /
// can_be_equipped_in_slot(). Weapon/armor/shield/mag each allow at most one
// equipped item at a time; units allow up to 4 simultaneously, each in its
// own slot (see UnitDetailsView.equippedSlotIndex). Tools/meseta can't be
// equipped at all in-game (default_equip_slot() throws for those), so
// there's nothing to enforce for them.
function equipCategoryOf(slot) {
  if (slot.data.category === 0x00) return "weapon";
  if (slot.data.category === 0x02) return "mag";
  if (slot.data.category === 0x01) {
    if (slot.data.type === 0x01) return "armor";
    if (slot.data.type === 0x02) return "shield";
    if (slot.data.type === 0x03) return "unit";
  }
  return null;
}

const EQUIP_CATEGORY_LABELS = { weapon: "Weapon", armor: "Armor", shield: "Shield", unit: "Unit", mag: "Mag" };

// Human-readable item category for the Type column - equipCategoryOf covers
// everything equippable; tools and meseta aren't equippable (so it returns
// null for them) but still have their own obvious label.
function itemTypeLabel(slot) {
  if (slot.data.isMeseta) return "Meseta";
  if (slot.data.category === 0x03) return "Tool";
  return EQUIP_CATEGORY_LABELS[equipCategoryOf(slot)] ?? "Unknown";
}

const UNIT_EQUIP_SLOT_COUNT = 4;

// Applies an equip/unequip toggle with the same constraints the real game
// enforces, instead of letting the checkbox set the raw flag directly:
//  - weapon/armor/shield/mag: equipping one auto-unequips any other
//    already-equipped item of that same category (newserv's
//    equip_item_index unequips whatever was in the slot first).
//  - unit: up to 4 can be equipped at once; equipping assigns the lowest
//    free slot index (0-3), refused once all 4 are taken.
//  - unequipping armor also unequips every currently-equipped unit, since
//    units require armor to be worn (newserv's unequip_item_index cascade).
// Returns false if the toggle was refused (caller should revert the
// checkbox); true otherwise. Only inventory slots reach this - bank items
// have no equip concept.
function setEquipped(c, slot, equipped) {
  const category = equipCategoryOf(slot);
  if (!category) {
    slot.equipped = equipped;
    return true;
  }

  if (!equipped) {
    slot.equipped = false;
    if (category === "unit") {
      new UnitDetailsView(slot.data.buf.bytes, slot.data.o).equippedSlotIndex = 0;
    } else if (category === "armor") {
      for (const other of c.inventory.items) {
        if (other.present && other.equipped && equipCategoryOf(other) === "unit") {
          other.equipped = false;
          new UnitDetailsView(other.data.buf.bytes, other.data.o).equippedSlotIndex = 0;
        }
      }
    }
    return true;
  }

  if (category === "unit") {
    const usedSlots = new Set(
      c.inventory.items
        .filter((s) => s !== slot && s.present && s.equipped && equipCategoryOf(s) === "unit")
        .map((s) => new UnitDetailsView(s.data.buf.bytes, s.data.o).equippedSlotIndex),
    );
    let freeSlot = -1;
    for (let i = 0; i < UNIT_EQUIP_SLOT_COUNT; i++) {
      if (!usedSlots.has(i)) {
        freeSlot = i;
        break;
      }
    }
    if (freeSlot < 0) {
      alert("All 4 unit slots are already equipped. Unequip one first.");
      return false;
    }
    new UnitDetailsView(slot.data.buf.bytes, slot.data.o).equippedSlotIndex = freeSlot;
    slot.equipped = true;
    return true;
  }

  for (const other of c.inventory.items) {
    if (other !== slot && other.present && other.equipped && equipCategoryOf(other) === category) {
      other.equipped = false;
    }
  }
  slot.equipped = true;
  return true;
}

const EDIT_ICON_SVG = '<path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path>';
const DELETE_ICON_SVG =
  '<polyline points="3 6 5 6 21 6"></polyline>' +
  '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>' +
  '<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>';

function iconButton(title, svgInner) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "icon-button";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.innerHTML =
    `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${svgInner}</svg>`;
  return btn;
}

// Renders one inventory/bank row. Edits that only touch this row's own
// fields (present/equipped/amount/id/data2/meseta) are applied in place.
// Edits that change the item's *type* (search select, or typing new data1
// hex) rebuild the whole row instead of patching cells individually - the
// meseta cell's presence and the data1/search display both depend on what
// kind of item this is, and patching them independently drifted out of
// sync (the search box updated but the raw-hex field next to it didn't).
function itemRow(index, slot, isInventorySlot, c) {
  let tr = document.createElement("tr");

  function rebuild() {
    const fresh = itemRow(index, slot, isInventorySlot, c);
    tr.replaceWith(fresh);
    tr = fresh;
  }

  // .row-actions is a flex container on a *child* div, not the <td> itself -
  // display:flex on a td strips its default display:table-cell, which
  // silently breaks `vertical-align: middle` (a table-cell-only property).
  // With the flex box on the td directly, rows with a taller sibling cell
  // (e.g. a mag's multi-line Details text) rendered these icons pinned to
  // the top of the row instead of vertically centered.
  const actionsTd = document.createElement("td");
  const rowActions = document.createElement("div");
  rowActions.className = "row-actions";
  actionsTd.appendChild(rowActions);
  const editItemBtn = iconButton("Edit item", EDIT_ICON_SVG);
  editItemBtn.disabled = !state.itemNames;
  editItemBtn.addEventListener("click", () => {
    openItemEditor(slot, state.itemNames, state.dcItemNames, () => rebuild(), !!state.dc, state.itemStats);
  });
  rowActions.appendChild(editItemBtn);
  // There's no raw "present" checkbox: it's driven by whether a slot has an
  // item in it at all, not toggled directly - newserv's own debug tooling
  // flags present=0 on a slot that's otherwise counted as an item as data
  // corruption ("missing present flag"), so leaving it set while emptying an
  // item wouldn't make sense. Every row reaching here is already present
  // (only occupied slots get a row at all - see renderInventory/renderBank),
  // so clearing always removes this row from the list entirely, which shifts
  // every row after it - a full section redraw, not a local one.
  const clearBtn = iconButton("Clear item", DELETE_ICON_SVG);
  clearBtn.addEventListener("click", () => {
    slot.clear();
    refreshCurrentSection();
  });
  rowActions.appendChild(clearBtn);

  const indexTd = document.createElement("td");
  indexTd.textContent = String(index + 1);

  const middleTd = document.createElement("td");
  if (isInventorySlot) {
    const equipCb = document.createElement("input");
    equipCb.type = "checkbox";
    equipCb.checked = slot.equipped;
    equipCb.addEventListener("change", () => {
      const applied = setEquipped(c, slot, equipCb.checked);
      if (!applied) {
        equipCb.checked = slot.equipped;
        return;
      }
      // Equipping/unequipping can change other rows too (auto-unequipped
      // sibling of the same category, or units cascaded off with their
      // armor), so redraw the whole section rather than just this row.
      refreshCurrentSection();
    });
    middleTd.appendChild(equipCb);
  } else {
    const amountInput = numberInput(slot.amount, (v) => (slot.amount = v), { min: 0, max: maxAmountForSlot(slot) });
    amountInput.className = "amount-input";
    middleTd.appendChild(amountInput);
  }

  // Unlike bank, inventory items have no dedicated amount field at all - a
  // slot only shows one when it actually holds a stackable tool (see
  // InventoryItemSlotView.amount); everything else is a single item, same
  // as how the Meseta cell below only appears for meseta.
  const inventoryAmountTd = document.createElement("td");
  if (isInventorySlot) {
    const maxAmount = maxAmountForSlot(slot);
    if (maxAmount > 1) {
      const amountInput = numberInput(slot.amount, (v) => (slot.amount = v), { min: 1, max: maxAmount });
      amountInput.className = "amount-input";
      inventoryAmountTd.appendChild(amountInput);
    }
  }

  const typeTd = document.createElement("td");
  typeTd.textContent = itemTypeLabel(slot);

  const itemTd = document.createElement("td");
  itemTd.className = "item-search-cell";
  const itemNameSpan = document.createElement("span");
  itemNameSpan.className = "item-name-display";
  itemTd.appendChild(itemNameSpan);
  itemNameSpan.textContent = displayNameForSlot(slot);
  const addBadge = (text, title) => {
    const badge = document.createElement("span");
    badge.className = "item-badge";
    badge.textContent = text;
    badge.title = title;
    itemTd.append(" ", badge);
  };
  if (slot.data.category === 0x00 && new WeaponDetailsView(slot.data.buf.bytes, slot.data.o).isUnidentified) {
    addBadge("Untekked", "Not yet identified by the Tekker. The game hides its special, or its name if it's a rare.");
  }
  if (slot.data.isWrapped && !(state.dc && slot.data.category === 0x02)) {
    addBadge("Gift-wrapped", "The game shows this as a present until it's opened.");
  }

  // A text summary of data1/data2's instance-specific fields (grind,
  // percentages, mag stats, custom names, etc. - see itemDetailsSummary.js)
  // instead of the raw hex itself, which meant nothing without opening the
  // "Edit item…" dialog. Still read-only here for the same reason data1/
  // data2 were: hand-editing easily produces a byte pattern the game
  // doesn't recognize as valid, so real edits go through that dialog.
  //
  // No "id" field here either (never was): it's a transient instance ID the
  // server completely reassigns every time a character joins a lobby or
  // game (see newserv's Lobby::assign_inventory_and_bank_item_ids, called
  // from half a dozen places), so whatever's in the save file has zero
  // effect on anything.
  const detailsTd = document.createElement("td");
  detailsTd.className = "item-details-display";
  detailsTd.textContent = describeItemDetails(slot, !!state.dc);

  if (isInventorySlot) {
    tr.append(indexTd, actionsTd, middleTd, inventoryAmountTd, typeTd, itemTd, detailsTd);
  } else {
    tr.append(indexTd, actionsTd, middleTd, typeTd, itemTd, detailsTd);
  }

  if (isInventorySlot) {
    const meseTd = document.createElement("td");
    if (slot.data.isMeseta) {
      meseTd.appendChild(numberInput(slot.data.meseta, (v) => (slot.data.meseta = v)));
    }
    tr.appendChild(meseTd);
  }

  return tr;
}

addSaveHint(document.getElementById("gc-download-button"));
document.getElementById("gc-download-button").addEventListener("click", () => {
  compactInventoryAndBank(state.gc.characterFile);
  const newBytes = saveGciCharacterFile(state.gc);
  const { cardSource } = state.gc;
  if (cardSource) {
    downloadBytes(replaceSaveOnCard(cardSource.imageBytes, cardSource.save, newBytes), editedCardName(state.gc.sourceFileName));
    return;
  }
  const name = state.gc.sourceFileName?.replace(/(\.gci)?$/i, "-edited.gci") ?? "character-edited.gci";
  downloadBytes(newBytes, name);
});

// The UI lets any of the 30/200 slots be filled or cleared directly with no
// "number of items" input, but the game requires items packed contiguously
// from slot 0 with numItems matching - there's no gaps concept. This moves
// every present item to the front (preserving order) and recomputes
// numItems, for every character, not just the one currently displayed.
function compactInventoryAndBank(characterFile) {
  for (const c of characterFile.characters) {
    if (c.isEmpty) continue;
    c.inventory.compact();
    c.bank.compact();
  }
}

// ---------- Dreamcast editor ----------

function loadDcCharacter(vms, seed, sourceFileName, vmuSource, shuffleTables = null) {
  const decryptedData = decryptFixedSizeSection(vms.dataSection, seed, false, { shuffleTables });
  const character = new DcCharacterView(decryptedData);
  // See InventoryView.discardStaleSlotsBeyondCount (gcCharacter.js) - DC
  // reuses the exact same inventory layout GC does, so the same real-file-
  // observed leftover-item-bytes issue applies here too.
  character.inventory.discardStaleSlotsBeyondCount();
  character.bank.discardStaleSlotsBeyondCount();
  state.dc = { vms, decryptedData, round1Seed: seed, shuffleTables, sourceFileName, character, selectedSection: "details", vmuSource };
  state.gc = null;
  gcEditorEl.hidden = true;
  dcEditorEl.hidden = false;
  document.querySelectorAll("#dc-section-tabs .vtab").forEach((b) => b.classList.toggle("active", b.dataset.section === "details"));
  document.getElementById("dc-download-button").textContent = vmuSource ? "Download edited VMU image" : "Download edited .vms";
  renderDcSectionContent();
}

for (const btn of document.querySelectorAll("#dc-section-tabs .vtab")) {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#dc-section-tabs .vtab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.dc.selectedSection = btn.dataset.section;
    renderDcSectionContent();
  });
}

function renderDcSectionContent() {
  const container = document.getElementById("dc-section-content");
  container.innerHTML = "";
  const c = state.dc.character;
  switch (state.dc.selectedSection) {
    case "inventory":
      container.appendChild(renderInventory(c));
      break;
    case "bank":
      container.appendChild(renderBank(c));
      break;
    default:
      container.appendChild(renderDcDetails(c));
  }
}

// DC has no dedicated Level & experience / Stats / Guild card markup of its
// own - it reuses the exact same fieldset builders as GC (renderLevelExperience,
// renderStatsFieldset, renderGuildCardFieldset), since CharacterStatsView and
// DcGuildCardView.guildCardNumber expose the same shape GC's equivalents do.
// Fields with no GC equivalent (the two online-mail identity strings) get
// their own fieldset below.
function renderDcDetails(c) {
  const wrap = document.createElement("div");

  const basics = document.createElement("div");
  basics.className = "field-grid";
  basics.appendChild(field("Name", textInput(c.name.text ?? "", (v) => (c.name = v), 16)));
  basics.appendChild(field("Class", selectInput(c.disp.visual.charClass, CHAR_CLASS_NAMES, (v) => (c.disp.visual.charClass = v))));
  basics.appendChild(field("Section ID", selectInput(c.disp.visual.sectionId, SECTION_ID_NAMES, (v) => (c.disp.visual.sectionId = v))));
  basics.appendChild(field("Meseta", numberInput(c.meseta, (v) => (c.meseta = v), { min: 0, max: 999999 })));
  basics.appendChild(field("Play time (seconds)", numberInput(c.playTimeSeconds, (v) => (c.playTimeSeconds = v), { min: 0 })));
  wrap.appendChild(basics);

  wrap.appendChild(renderLevelExperience(c, refreshCurrentSection));
  wrap.appendChild(renderStatsFieldset(c));
  wrap.appendChild(renderGuildCardFieldset(c));

  const networkFieldset = document.createElement("fieldset");
  const networkLegend = document.createElement("legend");
  networkLegend.textContent = "PPP dial-up credentials";
  networkFieldset.appendChild(networkLegend);
  const networkHint = document.createElement("p");
  networkHint.className = "hint";
  networkHint.textContent =
    "The Dreamcast Broadband Adapter's PPP username/password (see README/src/dcCharacter.js).";
  networkFieldset.appendChild(networkHint);
  const networkGrid = document.createElement("div");
  networkGrid.className = "field-grid";
  networkGrid.appendChild(field("PPP username", textInput(c.pppUsername, (v) => (c.pppUsername = v), 28)));
  networkGrid.appendChild(field("PPP password", textInput(c.pppPassword, (v) => (c.pppPassword = v), 16)));
  networkFieldset.appendChild(networkGrid);
  wrap.appendChild(networkFieldset);

  return wrap;
}

function buildEditedVmsBytes() {
  state.dc.character.inventory.compact();
  state.dc.character.bank.compact();
  const encrypted = encryptFixedSizeSection(state.dc.decryptedData, state.dc.round1Seed, false, {
    shuffleTables: state.dc.shuffleTables,
  });
  const newFileBytes = state.dc.vms.raw.slice();
  const newVms = new VmsFile(newFileBytes);
  newVms.setDataSection(encrypted);
  newVms.recomputeChecksum();
  return newFileBytes;
}

addSaveHint(document.getElementById("dc-download-button"));
document.getElementById("dc-download-button").addEventListener("click", () => {
  const editedVmsBytes = buildEditedVmsBytes();

  if (state.dc.vmuSource) {
    const imageBytes = state.dc.vmuSource.imageBytes.slice();
    const vmu = new VmuImage(imageBytes);
    vmu.writeFile(state.dc.vmuSource.filename, editedVmsBytes);
    const name = state.dc.sourceFileName?.replace(/(\.\w+)?$/, "-edited$1") ?? "vmu-edited.bin";
    downloadBytes(imageBytes, name);
    return;
  }

  const name = state.dc.sourceFileName?.replace(/(\.vms)?$/i, "-edited.vms") ?? "character-edited.vms";
  downloadBytes(editedVmsBytes, name);
});
