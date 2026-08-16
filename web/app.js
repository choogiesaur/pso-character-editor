import { GciFile, GciDataType, GCI_HEADER_SIZE } from "../src/gci.js";
import { VmsFile, VMS_HEADER_SIZE } from "../src/vms.js";
import { seedFromSystemFile, openGciCharacterFile, saveGciCharacterFile } from "../src/gcSaveEditor.js";
import { CHAR_CLASS_NAMES, SECTION_ID_NAMES } from "../src/gcCharacter.js";
import { decryptFixedSizeSection, encryptFixedSizeSection } from "../src/encryption.js";
import { loadItemNames } from "./itemSearch.js";
import { openItemEditor } from "./itemEditor.js";
import { experienceForLevel, levelForExperience } from "../src/levelExp.js";
import { WeaponDetailsView } from "../src/itemDetails.js";

const state = {
  loadedFiles: [], // { name, bytes, sniff }
  gc: null, // { gci, decryptedData, round1Seed, characterFile, sourceFileName, selectedSlot, selectedSection }
  dc: null, // { vms, decryptedData, round1Seed, sourceFileName }
  itemNames: null,
  expTable: null,
};

loadItemNames().then((m) => {
  state.itemNames = m;
  if (state.gc && (state.gc.selectedSection === "inventory" || state.gc.selectedSection === "bank")) {
    renderSectionContent();
  }
});

fetch("./data/exp-table.json")
  .then((r) => r.json())
  .then((t) => {
    state.expTable = t;
    if (state.gc && state.gc.selectedSection === "details") {
      renderSectionContent();
    }
  });

// ---------- generic helpers ----------

function downloadBytes(bytes, filename) {
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function parseHexSeed(str) {
  const clean = (str || "").trim().replace(/^0x/i, "");
  if (!/^[0-9a-f]{1,8}$/i.test(clean)) return null;
  return parseInt(clean, 16) >>> 0;
}

// ---------- file loading / auto-detection ----------

function sniffBytes(bytes) {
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
    return "Dreamcast save file (.vms)";
  }
  return "Unrecognized file format";
}

const dropZone = document.getElementById("drop-zone");
const fileInput = document.getElementById("file-input");
const loadedFilesList = document.getElementById("loaded-files-list");
const seedRow = document.getElementById("seed-row");
const seedInput = document.getElementById("seed-override");
const statusEl = document.getElementById("load-status");
const errorEl = document.getElementById("load-error");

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
  addFiles(Array.from(e.dataTransfer.files));
});
fileInput.addEventListener("change", () => {
  // Snapshot into a plain array before clearing input.value: in at least
  // some engines, resetting .value invalidates the live FileList that was
  // already handed off, which would silently truncate an in-flight
  // multi-file async loop to just the first file.
  const files = Array.from(fileInput.files);
  fileInput.value = "";
  addFiles(files);
});
seedInput.addEventListener("input", () => tryAutoLoad());

async function addFiles(fileList) {
  for (const file of fileList) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniff = sniffBytes(bytes);
    state.loadedFiles.push({ name: file.name, bytes, sniff });
  }
  renderLoadedFiles();
  tryAutoLoad();
}

function removeFile(index) {
  state.loadedFiles.splice(index, 1);
  renderLoadedFiles();
  tryAutoLoad();
}

function renderLoadedFiles() {
  loadedFilesList.innerHTML = "";
  state.loadedFiles.forEach((entry, i) => {
    const row = document.createElement("div");
    row.className = "loaded-file";
    const label = document.createElement("span");
    label.textContent = `${entry.name} — ${describeSniff(entry)}`;
    const removeBtn = document.createElement("button");
    removeBtn.className = "secondary";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", () => removeFile(i));
    row.append(label, removeBtn);
    loadedFilesList.appendChild(row);
  });
}

function tryAutoLoad() {
  errorEl.textContent = "";
  statusEl.textContent = "";

  const gcSystem = state.loadedFiles.find((f) => f.sniff.platform === "gc" && f.sniff.gci.dataType === GciDataType.SYSTEM);
  const gcCharacter = state.loadedFiles.find((f) => f.sniff.platform === "gc" && f.sniff.gci.dataType === GciDataType.CHARACTER);
  const dcFile = state.loadedFiles.find((f) => f.sniff.platform === "dc");
  const seedOverride = parseHexSeed(seedInput.value);

  seedRow.hidden = !((gcCharacter && !gcSystem) || dcFile);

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
    }
    return;
  }

  if (dcFile) {
    if (seedOverride === null) {
      statusEl.textContent = "Dreamcast save loaded — enter its seed/serial number above to decrypt.";
      return;
    }
    try {
      loadDcCharacter(dcFile.bytes, seedOverride, dcFile.name);
    } catch (e) {
      errorEl.textContent = e.message;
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

function loadGcCharacter(bytes, seed, sourceFileName) {
  const { gci, decryptedData, characterFile } = openGciCharacterFile(bytes, seed);
  state.gc = {
    gci,
    decryptedData,
    round1Seed: seed,
    characterFile,
    sourceFileName,
    selectedSlot: Math.max(characterFile.characters.findIndex((c) => !c.isEmpty), 0),
    selectedSection: "details",
  };
  state.dc = null;
  dcEditorEl.hidden = true;
  gcEditorEl.hidden = false;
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
    note.textContent = "This slot looks unused (its signature field is zero) — fields below may not be meaningful.";
    container.appendChild(note);
  }

  switch (state.gc.selectedSection) {
    case "inventory":
      container.appendChild(renderInventory(c));
      break;
    case "bank":
      container.appendChild(renderBank(c));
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
  basics.appendChild(field("Class", selectInput(c.disp.visual.charClass, CHAR_CLASS_NAMES, (v) => (c.disp.visual.charClass = v))));
  basics.appendChild(field("Section ID", selectInput(c.disp.visual.sectionId, SECTION_ID_NAMES, (v) => (c.disp.visual.sectionId = v))));
  basics.appendChild(field("Meseta", numberInput(c.meseta, (v) => (c.meseta = v), { min: 0, max: 999999 })));
  basics.appendChild(field("Play time (seconds)", numberInput(c.playTimeSeconds, (v) => (c.playTimeSeconds = v), { min: 0 })));
  basics.appendChild(field("Death count", numberInput(c.deathCount, (v) => (c.deathCount = v), { min: 0 })));
  wrap.appendChild(basics);

  wrap.appendChild(renderLevelExperience(c));

  const statsFieldset = document.createElement("fieldset");
  const statsLegend = document.createElement("legend");
  statsLegend.textContent = "Stats";
  statsFieldset.appendChild(statsLegend);
  const statsGrid = document.createElement("div");
  statsGrid.className = "field-grid";
  for (const stat of ["atp", "mst", "evp", "hp", "dfp", "ata", "lck"]) {
    statsGrid.appendChild(
      field(stat.toUpperCase(), numberInput(c.disp.stats[stat], (v) => (c.disp.stats[stat] = v), { min: 0, max: 9999 }))
    );
  }
  statsFieldset.appendChild(statsGrid);
  wrap.appendChild(statsFieldset);

  const gcFieldset = document.createElement("fieldset");
  const gcLegend = document.createElement("legend");
  gcLegend.textContent = "Guild card";
  gcFieldset.appendChild(gcLegend);
  const gcGrid = document.createElement("div");
  gcGrid.className = "field-grid";
  gcGrid.appendChild(field("Guild card number", numberInput(c.guildCard.guildCardNumber, (v) => (c.guildCard.guildCardNumber = v))));
  gcFieldset.appendChild(gcGrid);
  wrap.appendChild(gcFieldset);

  return wrap;
}

// Level and experience are tied together: PSO's level-up requirements come
// from a fixed, class-independent table (see src/levelExp.js), so changing
// one should update the other rather than let them drift into a combination
// the game itself could never produce. Changing level snaps experience to
// that level's minimum; changing experience recomputes the level the game
// would consider you at.
function renderLevelExperience(c) {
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

  const grid = document.createElement("div");
  grid.className = "field-grid";

  const levelInput = numberInput(
    c.level,
    (v) => {
      c.level = v;
      if (state.expTable) c.disp.experience = experienceForLevel(state.expTable, v);
      renderSectionContent();
    },
    { min: 0, max: 199 }
  );
  grid.appendChild(field("Level (stored 0-indexed)", levelInput));

  const expInput = numberInput(
    c.disp.experience,
    (v) => {
      c.disp.experience = v;
      if (state.expTable) c.level = levelForExperience(state.expTable, v);
      renderSectionContent();
    },
    { min: 0 }
  );
  grid.appendChild(field("Experience", expInput));

  fieldset.appendChild(grid);
  return fieldset;
}

function renderInventory(c) {
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = `Inventory (${c.inventory.numItems} items)`;
  fieldset.appendChild(legend);

  fieldset.appendChild(
    field(
      "Number of items",
      numberInput(
        c.inventory.numItems,
        (v) => {
          c.inventory.numItems = v;
          renderSectionContent();
        },
        { min: 0, max: 30 }
      )
    )
  );

  const table = document.createElement("table");
  table.className = "items";
  table.innerHTML =
    "<thead><tr><th>#</th><th>Equipped</th><th>Item</th><th>data1</th><th>id</th><th>data2</th><th>Meseta</th></tr></thead>";
  const tbody = document.createElement("tbody");
  c.inventory.items.slice(0, Math.max(c.inventory.numItems, 0)).forEach((slot, i) => {
    tbody.appendChild(itemRow(i, slot, true));
  });
  table.appendChild(tbody);
  fieldset.appendChild(table);
  return fieldset;
}

function renderBank(c) {
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = `Bank (${c.bank.numItems} items)`;
  fieldset.appendChild(legend);

  const grid = document.createElement("div");
  grid.className = "field-grid";
  grid.appendChild(field("Bank meseta", numberInput(c.bank.meseta, (v) => (c.bank.meseta = v), { min: 0, max: 999999 })));
  grid.appendChild(
    field(
      "Number of items",
      numberInput(
        c.bank.numItems,
        (v) => {
          c.bank.numItems = v;
          renderSectionContent();
        },
        { min: 0, max: 200 }
      )
    )
  );
  fieldset.appendChild(grid);

  const table = document.createElement("table");
  table.className = "items";
  table.innerHTML = "<thead><tr><th>#</th><th>Amount</th><th>Item</th><th>data1</th><th>id</th><th>data2</th></tr></thead>";
  const tbody = document.createElement("tbody");
  c.bank.items.slice(0, Math.max(c.bank.numItems, 0)).forEach((slot, i) => {
    tbody.appendChild(itemRow(i, slot, false));
  });
  table.appendChild(tbody);
  fieldset.appendChild(table);
  return fieldset;
}

// The base item name (from the name table) plus, for S-rank weapons, their
// player-given custom name - otherwise a weapon like "TWIN" shows the same
// generic name everywhere and the thing that actually distinguishes one
// S-rank weapon from another (what the player typed in) is invisible until
// you open the item editor.
function displayNameForSlot(slot) {
  if (!state.itemNames) return "loading item names…";
  const baseName = state.itemNames.get(slot.data.primaryIdentifierHex) ?? `(unrecognized: ${slot.data.primaryIdentifierHex})`;
  if (slot.data.category === 0x00) {
    const weapon = new WeaponDetailsView(slot.data.buf.bytes, slot.data.o);
    if (weapon.isSRank && weapon.customName) {
      return `${baseName} (${weapon.customName})`;
    }
  }
  return baseName;
}

// Renders one inventory/bank row. Edits that only touch this row's own
// fields (present/equipped/amount/id/data2/meseta) are applied in place.
// Edits that change the item's *type* (search select, or typing new data1
// hex) rebuild the whole row instead of patching cells individually - the
// meseta cell's presence and the data1/search display both depend on what
// kind of item this is, and patching them independently drifted out of
// sync (the search box updated but the raw-hex field next to it didn't).
function itemRow(index, slot, isInventorySlot) {
  let tr = document.createElement("tr");

  function rebuild() {
    const fresh = itemRow(index, slot, isInventorySlot);
    tr.replaceWith(fresh);
    tr = fresh;
  }

  // There's no "present" checkbox here: every counted slot (0..numItems-1)
  // is expected to have present=1 - newserv's own debug tooling flags
  // present=0 within that range as data corruption ("missing present
  // flag"), so it's not a real per-item toggle a save should ever have off.
  // It's forced true for all counted slots at download time instead (see
  // the gc-download-button handler) rather than exposed as an editable
  // field.
  const middleTd = document.createElement("td");
  if (isInventorySlot) {
    const equipCb = document.createElement("input");
    equipCb.type = "checkbox";
    equipCb.checked = slot.equipped;
    equipCb.addEventListener("change", () => (slot.equipped = equipCb.checked));
    middleTd.appendChild(equipCb);
  } else {
    middleTd.appendChild(numberInput(slot.amount, (v) => (slot.amount = v), { min: 0 }));
  }

  const itemTd = document.createElement("td");
  itemTd.className = "item-search-cell";
  const itemNameSpan = document.createElement("span");
  itemNameSpan.className = "item-name-display";
  itemTd.appendChild(itemNameSpan);
  const editItemBtn = document.createElement("button");
  editItemBtn.type = "button";
  editItemBtn.className = "secondary edit-item-button";
  editItemBtn.textContent = "Edit item…";
  editItemBtn.disabled = !state.itemNames;
  editItemBtn.addEventListener("click", () => {
    openItemEditor(slot, state.itemNames, () => rebuild());
  });
  itemTd.appendChild(editItemBtn);
  itemNameSpan.textContent = displayNameForSlot(slot);

  // data1/data2 are fully determined by whichever item is picked above (plus
  // instance-specific bytes - grind, percentages, mag stats, custom names -
  // that are edited through the "Edit item…" dialog instead). They're
  // read-only display here rather than free-text: hand-editing raw hex
  // easily produces a byte pattern the game doesn't recognize as valid.
  const data1Td = document.createElement("td");
  data1Td.className = "raw-hex-display";
  data1Td.textContent = slot.data.data1Hex;

  const idTd = document.createElement("td");
  const idInput = numberInput(slot.data.id, (v) => (slot.data.id = v));
  idInput.title =
    "A unique instance ID the game assigns each item when it's created (drop, purchase, etc.) - used internally to reference this exact item, e.g. in equip/drop network messages. It has nothing to do with the item's type or stats, and there's normally no reason to change it.";
  idTd.appendChild(idInput);

  const data2Td = document.createElement("td");
  data2Td.className = "raw-hex-display";
  data2Td.textContent = slot.data.data2Hex;

  tr.append(document.createTextNode(String(index)), middleTd, itemTd, data1Td, idTd, data2Td);

  if (isInventorySlot) {
    const meseTd = document.createElement("td");
    if (slot.data.isMeseta) {
      meseTd.appendChild(numberInput(slot.data.meseta, (v) => (slot.data.meseta = v)));
    }
    tr.appendChild(meseTd);
  }

  return tr;
}

document.getElementById("gc-download-button").addEventListener("click", () => {
  normalizePresentFlags(state.gc.characterFile);
  const newBytes = saveGciCharacterFile(state.gc);
  const name = state.gc.sourceFileName?.replace(/(\.gci)?$/i, "-edited.gci") ?? "character-edited.gci";
  downloadBytes(newBytes, name);
});

// The UI has no "present" toggle (see itemRow), so make sure every counted
// slot actually has it set before saving - covers both slots the user never
// touched and any pre-existing "missing present flag" anomaly in a save
// loaded from elsewhere. Runs across every character, not just the one
// currently displayed.
function normalizePresentFlags(characterFile) {
  for (const c of characterFile.characters) {
    if (c.isEmpty) continue;
    for (const slot of c.inventory.items.slice(0, c.inventory.numItems)) slot.present = true;
    for (const slot of c.bank.items.slice(0, c.bank.numItems)) slot.present = true;
  }
}

// ---------- Dreamcast editor (raw byte editor) ----------

function loadDcCharacter(bytes, seed, sourceFileName) {
  const vms = new VmsFile(bytes);
  const decryptedData = decryptFixedSizeSection(vms.dataSection, seed, false, { skipChecksum: true });
  state.dc = { vms, decryptedData, round1Seed: seed, sourceFileName };
  state.gc = null;
  gcEditorEl.hidden = true;
  dcEditorEl.hidden = false;
  renderDcHexGrid();
}

function renderDcHexGrid() {
  const container = document.getElementById("dc-hex-grid");
  container.innerHTML = "";
  const bytes = state.dc.decryptedData;
  const bytesPerRow = 16;
  for (let rowStart = 0; rowStart < bytes.length; rowStart += bytesPerRow) {
    const row = document.createElement("div");
    row.className = "hex-row";

    const offsetSpan = document.createElement("span");
    offsetSpan.className = "hex-offset";
    offsetSpan.textContent = rowStart.toString(16).padStart(6, "0");
    row.appendChild(offsetSpan);

    const rowLen = Math.min(bytesPerRow, bytes.length - rowStart);
    for (let i = 0; i < rowLen; i++) {
      const input = document.createElement("input");
      input.className = "hex-byte";
      input.maxLength = 2;
      input.value = bytes[rowStart + i].toString(16).padStart(2, "0");
      input.addEventListener("change", () => {
        const v = parseInt(input.value, 16);
        if (!Number.isNaN(v) && v >= 0 && v <= 255) {
          bytes[rowStart + i] = v;
          input.value = v.toString(16).padStart(2, "0");
        } else {
          input.value = bytes[rowStart + i].toString(16).padStart(2, "0");
        }
        asciiSpan.textContent = asciiForRow();
      });
      row.appendChild(input);
    }

    const asciiSpan = document.createElement("span");
    asciiSpan.className = "hex-ascii";
    function asciiForRow() {
      let s = "";
      for (let i = 0; i < rowLen; i++) {
        const b = bytes[rowStart + i];
        s += b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ".";
      }
      return s;
    }
    asciiSpan.textContent = asciiForRow();
    row.appendChild(asciiSpan);

    container.appendChild(row);
  }
}

document.getElementById("dc-download-button").addEventListener("click", () => {
  const encrypted = encryptFixedSizeSection(state.dc.decryptedData, state.dc.round1Seed, false, { writeChecksum: false });
  const newFileBytes = state.dc.vms.raw.slice();
  const newVms = new VmsFile(newFileBytes);
  newVms.setDataSection(encrypted);
  newVms.recomputeChecksum();
  const name = state.dc.sourceFileName?.replace(/(\.vms)?$/i, "-edited.vms") ?? "character-edited.vms";
  downloadBytes(newFileBytes, name);
});
