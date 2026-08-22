// Episode III card/deck editor page. Loads a PSO3_SYSTEM + PSO3_CHARACTER
// pair, decrypts with the same GameCube save cipher Episodes I & II use, and
// edits the card collection through src/ep3Character.js.

import { GciFile, GciSystemFile, GciDataType, decryptGciCharacterData, encryptGciCharacterData } from "../src/gci.js";
import { Ep3CharacterFileView, NUM_CARD_IDS } from "../src/ep3Character.js";
import {
  el,
  cardTile,
  buildFilterBar,
  makeFilterState,
  cardMatches,
  openCardDetail,
  openAbilityGlossary,
} from "./ep3Cards.js";

const dropZone = document.getElementById("drop-zone");
const fileInput = document.getElementById("file-input");
const loadedFilesList = document.getElementById("loaded-files-list");
const statusEl = document.getElementById("load-status");
const errorEl = document.getElementById("load-error");
const editorEl = document.getElementById("editor");
const charTabsEl = document.getElementById("char-tabs");
const sectionContentEl = document.getElementById("section-content");

const state = {
  files: [], // { name, bytes, gci, dataType }
  seed: null,
  characterFile: null,
  decrypted: null,
  sourceFileName: null,
  selectedSlot: 0,
  selectedSection: "details",
  selectedDeck: 0,
  cardFilters: makeFilterState(),
  deckFilters: makeFilterState(),
};

let allCards = [];
let cardsById = new Map();
let allAbilities = [];
let abilitiesByName = new Map();

const cardsReady = Promise.all([
  fetch("./data/ep3-cards.json").then((r) => (r.ok ? r.json() : [])).catch(() => []),
  fetch("./data/ep3-abilities.json").then((r) => (r.ok ? r.json() : [])).catch(() => []),
]).then(([cards, abilities]) => {
  allCards = cards.slice().sort((a, b) => a.id - b.id);
  cardsById = new Map(allCards.map((c) => [c.id, c]));
  allAbilities = abilities.slice().sort((a, b) => a.name.localeCompare(b.name));
  abilitiesByName = new Map(allAbilities.map((a) => [a.name, a]));
});

// ---------- generic helpers (mirrors app.js) ----------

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

// ---------- loading ----------

function sniff(bytes) {
  if (bytes.length <= 0x2088) return null;
  try {
    const gci = new GciFile(bytes);
    return { gci, dataType: gci.dataType };
  } catch {
    return null;
  }
}

async function handleFiles(fileList) {
  errorEl.textContent = "";
  for (const file of fileList) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniff(bytes);
    if (!sniffed) {
      errorEl.textContent = `${file.name} doesn't look like a .gci save file.`;
      continue;
    }
    state.files = state.files.filter((f) => f.name !== file.name);
    state.files.push({ name: file.name, bytes, ...sniffed });
  }
  renderLoadedFiles();
  tryLoad();
}

function renderLoadedFiles() {
  loadedFilesList.replaceChildren();
  for (const f of state.files) {
    const label = f.dataType === GciDataType.EP3_CHARACTER ? "Episode III character"
      : f.dataType === GciDataType.SYSTEM ? "system"
      : f.dataType;
    loadedFilesList.appendChild(el("div", "loaded-file", `${f.name} — ${label}`));
  }
}

function tryLoad() {
  const sysFile = state.files.find((f) => f.dataType === GciDataType.SYSTEM);
  const charFile = state.files.find((f) => f.dataType === GciDataType.EP3_CHARACTER);

  if (!charFile) {
    statusEl.textContent = state.files.length
      ? "Waiting for an Episode III character file (PSO3_CHARACTER)."
      : "";
    return;
  }
  if (!sysFile) {
    statusEl.textContent = "Waiting for the matching PSO3_SYSTEM file, which supplies the encryption seed.";
    return;
  }

  try {
    const seed = new GciSystemFile(sysFile.gci.dataSection).round1Seed;
    const decrypted = decryptGciCharacterData(charFile.gci.dataSection, seed);
    const characterFile = new Ep3CharacterFileView(decrypted);

    state.seed = seed;
    state.decrypted = decrypted;
    state.characterFile = characterFile;
    state.sourceFileName = charFile.name;
    state.selectedSlot = characterFile.characters.findIndex((c) => !c.isEmpty);
    if (state.selectedSlot < 0) state.selectedSlot = 0;
    state.selectedSection = "details";
    state.selectedDeck = 0;
    state.cardFilters = makeFilterState();
    state.deckFilters = makeFilterState();

    const occupied = characterFile.characters.filter((c) => !c.isEmpty).length;
    statusEl.textContent = `Loaded ${occupied} character${occupied === 1 ? "" : "s"} (seed 0x${seed.toString(16).padStart(8, "0")}).`;
    errorEl.textContent = "";
    editorEl.hidden = false;
    renderCharTabs();
    renderSection();
  } catch (e) {
    errorEl.textContent = `Couldn't decrypt: ${e.message}. Are these two files from the same memory card?`;
    editorEl.hidden = true;
  }
}

// ---------- rendering ----------

function renderCharTabs() {
  charTabsEl.replaceChildren();
  state.characterFile.characters.forEach((c, i) => {
    if (c.isEmpty) return;
    const b = el("button", "char-tab", `${i + 1}: ${c.name.text || "(unnamed)"}`);
    if (i === state.selectedSlot) b.classList.add("active");
    b.addEventListener("click", () => {
      state.selectedSlot = i;
      renderCharTabs();
      renderSection();
    });
    charTabsEl.appendChild(b);
  });
}

document.querySelectorAll("#section-tabs .vtab").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.selectedSection = btn.dataset.section;
    document.querySelectorAll("#section-tabs .vtab").forEach((b) => b.classList.toggle("active", b === btn));
    renderSection();
  });
});

function renderSection() {
  if (!state.characterFile) return;
  const c = state.characterFile.character(state.selectedSlot);
  sectionContentEl.replaceChildren();
  if (state.selectedSection === "details") renderDetails(c);
  else if (state.selectedSection === "cards") renderCards(c);
  else renderDecks(c);
}

function renderDetails(c) {
  const grid = el("div", "field-grid");
  grid.appendChild(field("Name", textInput(c.name.text ?? "", (v) => (c.name = v), 10)));
  grid.appendChild(field("Play time (seconds)", numberInput(c.playTimeSeconds, (v) => (c.playTimeSeconds = v), { min: 0 })));
  grid.appendChild(field(
    `Offline battle level exp (CLv ${c.offlineClv})`,
    numberInput(c.offlineClvExp, (v) => { c.offlineClvExp = v; renderSection(); }, { min: 0 })
  ));
  grid.appendChild(field(
    `Online battle level exp (CLv ${c.onlineClv})`,
    numberInput(c.onlineClvExp, (v) => { c.onlineClvExp = v; renderSection(); }, { min: 0 })
  ));
  sectionContentEl.appendChild(grid);

  const readOnly = el("div", "field-grid");
  const ro = (label, value) => {
    const input = document.createElement("input");
    input.type = "text";
    input.value = value;
    input.readOnly = true;
    readOnly.appendChild(field(label, input));
  };
  ro("Guild card number", String(c.guildCardNumber));
  ro("Save count", String(c.saveCount));
  ro("Deaths", String(c.deathCount));
  const counts = c.cardCounts;
  let distinct = 0;
  let total = 0;
  for (let i = 0; i < counts.length; i++) if (counts[i] > 0) { distinct++; total += counts[i]; }
  ro("Cards held", `${distinct} distinct, ${total} copies`);
  sectionContentEl.appendChild(el("h3", null, "Read-only"));
  sectionContentEl.appendChild(readOnly);
}
// ---------- card collection ----------

function renderCards(c) {
  const counts = new Uint8Array(c.cardCounts);
  const costs = [...new Set(allCards.map((x) => String(x.cost)))].sort();

  sectionContentEl.appendChild(el(
    "p",
    "hint warning",
    "Rare cards may not stick. Cards ranked S, SS, E or D2 are also tracked by a separate token list the game " +
      "re-scans to recompute their count, as an anti-cheating measure. Editing counts here does not update those " +
      "tokens, so a rare card's count can revert. Ordinary cards are unaffected."
  ));

  const rerender = (rebuild = false) => {
    if (rebuild) { renderSection(); return; }
    paint();
  };
  sectionContentEl.appendChild(buildFilterBar({
    filters: state.cardFilters,
    abilities: allAbilities,
    costs,
    onChange: rerender,
  }));

  const summary = el("p", "status");
  sectionContentEl.appendChild(summary);

  const bulk = el("div", "filter-row");
  const applyToVisible = (fn, confirmText) => {
    const visible = allCards.filter((card) => cardMatches(card, counts[card.id], state.cardFilters));
    if (!visible.length) return;
    if (confirmText && !confirm(`${confirmText} (${visible.length} cards shown)`)) return;
    for (const card of visible) counts[card.id] = fn(counts[card.id]);
    c.setCardCounts(counts);
    paint();
  };
  const oneEach = el("button", "secondary", "Give 1 of each shown");
  oneEach.type = "button";
  oneEach.addEventListener("click", () => applyToVisible((n) => (n > 0 ? n : 1), "Give one copy of every card currently shown?"));
  const maxEach = el("button", "secondary", "Set shown to 99");
  maxEach.type = "button";
  maxEach.addEventListener("click", () => applyToVisible(() => 99, "Set every card currently shown to 99 copies?"));
  const zeroEach = el("button", "secondary", "Remove all shown");
  zeroEach.type = "button";
  zeroEach.addEventListener("click", () => applyToVisible(() => 0, "Remove every card currently shown from the collection?"));
  bulk.append(oneEach, maxEach, zeroEach);
  sectionContentEl.appendChild(bulk);

  const grid = el("div", "card-grid");
  sectionContentEl.appendChild(grid);

  // Two blocks of card IDs exist in the game's table but aren't cards anyone
  // collects, and leaving them in the main grid makes the collection look
  // broken - one group looks like the art failed to load, the other like the
  // names are missing. They're still real IDs the save holds counts for, so
  // they stay editable, just gathered here.
  const uncollectable = el("details", "boss-section");
  const uncollectableSummary = document.createElement("summary");
  uncollectable.appendChild(uncollectableSummary);

  const slotHead = el("h4", null, "Your character's card slots");
  const slotNote = el(
    "p",
    "hint",
    "Twelve per side, one for each PSO character class. The game names these \u201c???\u201d and fills in the " +
      "name and portrait from your own character when you play, so on their own they show a class silhouette " +
      "and no name. They aren't collectable cards."
  );
  const slotGrid = el("div", "card-grid");

  const bossHead = el("h4", null, "Boss and unused cards");
  const bossNote = el(
    "p",
    "hint",
    "These have no artwork of their own \u2014 the game gives them a shared placeholder plate \u2014 and can " +
      "never be dropped. They read as boss, NPC or unused entries."
  );
  const bossGrid = el("div", "card-grid");

  uncollectable.append(slotHead, slotNote, slotGrid, bossHead, bossNote, bossGrid);
  sectionContentEl.appendChild(uncollectable);

  function paint() {
    let distinct = 0;
    let total = 0;
    for (let id = 0; id < NUM_CARD_IDS; id++) {
      if (counts[id] > 0) { distinct++; total += counts[id]; }
    }
    const shown = allCards.filter((card) => cardMatches(card, counts[card.id], state.cardFilters));
    summary.textContent =
      `${distinct} of ${allCards.length} cards collected, ${total} copies total — showing ${shown.length}.`;

    const slots = shown.filter((card) => card.playerCharacterSlot);
    const boss = shown.filter((card) => card.placeholderArt && !card.playerCharacterSlot);
    const normal = shown.filter((card) => !card.placeholderArt && !card.playerCharacterSlot);

    grid.replaceChildren();
    slotGrid.replaceChildren();
    bossGrid.replaceChildren();
    for (const card of slots) slotGrid.appendChild(cardCell(card));
    for (const card of boss) bossGrid.appendChild(cardCell(card));
    for (const el2 of [slotHead, slotNote, slotGrid]) el2.hidden = slots.length === 0;
    for (const el2 of [bossHead, bossNote, bossGrid]) el2.hidden = boss.length === 0;
    uncollectable.hidden = slots.length + boss.length === 0;
    slotHead.textContent = `Your character's card slots (${slots.length})`;
    bossHead.textContent = `Boss and unused cards (${boss.length})`;
    uncollectableSummary.textContent = `Cards you can't collect (${slots.length + boss.length})`;

    if (!normal.length) {
      grid.appendChild(el("p", "hint", slots.length + boss.length
        ? "No collectable cards match these filters \u2014 only the entries below."
        : "No cards match these filters."));
      return;
    }
    for (const card of normal) grid.appendChild(cardCell(card));
  }

  function cardCell(card) {
    const count = counts[card.id];
    const cell = el("div", "card-cell");
    if (count <= 0) cell.classList.add("unowned");
    cell.appendChild(cardTile(card, {
      count,
      owned: count > 0,
      onClick: () => openCardDetail(card, abilitiesByName, {
        allCards,
        onOpenCard: (other) => openCardDetail(other, abilitiesByName, { allCards }),
        count,
        offlineRank: state.characterFile.offlineRankFor(card.id, card.rank),
      }),
    }));
    const row = el("div", "card-cell-controls");
    const input = document.createElement("input");
    input.type = "number";
    input.min = 0;
    input.max = 99;
    input.value = count;
    input.className = "count-input";
    input.addEventListener("change", () => {
      counts[card.id] = Math.max(0, Math.min(99, Number(input.value) | 0));
      c.setCardCounts(counts);
      paint();
    });
    row.appendChild(input);
    cell.appendChild(row);
    return cell;
  }
  paint();
}

// ---------- decks ----------

function renderDecks(c) {
  const decks = c.decks;
  const counts = c.cardCounts;
  const built = decks.map((d, i) => ({ deck: d, index: i })).filter((d) => !d.deck.isEmpty);

  if (!built.length) {
    sectionContentEl.appendChild(el("p", "hint", "This character has no saved decks."));
    return;
  }
  if (!built.some((b) => b.index === state.selectedDeck)) state.selectedDeck = built[0].index;

  // One deck at a time, chosen from a tab strip (dropdown once there are
  // enough decks that tabs would wrap badly).
  const chooser = el("div", "deck-chooser");
  chooser.appendChild(el("span", "filter-label", "Deck"));
  if (built.length > 6) {
    const sel = document.createElement("select");
    for (const b of built) {
      const o = document.createElement("option");
      o.value = String(b.index);
      o.textContent = `${b.index + 1}. ${b.deck.name.text || "(unnamed)"}`;
      if (b.index === state.selectedDeck) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", () => { state.selectedDeck = Number(sel.value); renderSection(); });
    chooser.appendChild(sel);
  } else {
    const tabs = el("div", "chips");
    for (const b of built) {
      const t = el("button", "chip", `${b.index + 1}. ${b.deck.name.text || "(unnamed)"}`);
      t.type = "button";
      if (b.index === state.selectedDeck) t.classList.add("on");
      t.addEventListener("click", () => { state.selectedDeck = b.index; renderSection(); });
      tabs.appendChild(t);
    }
    chooser.appendChild(tabs);
  }
  sectionContentEl.appendChild(chooser);

  const deck = c.deck(state.selectedDeck);
  const ids = deck.cardIds;

  // Two columns: the selected deck in the middle of the page, the character's
  // available cards down the right - the page's own left nav is the third.
  const cols = el("div", "deck-columns");

  const deckCol = el("div", "deck-col");
  const head = el("div", "deck-head");
  head.appendChild(el("h3", null, deck.name.text || "(unnamed deck)"));
  const playable = Math.max(0, ids.length - 1);
  head.appendChild(el("p", "hint", `Card Count ${playable}/30${deck.modified ? ` — last saved ${deck.modified}` : ""}`));
  deckCol.appendChild(head);
  deckCol.appendChild(el(
    "p",
    "hint",
    "The first entry is the story character (SC) card, which the game excludes from the 30-card limit. " +
      "Deck contents are read-only for now."
  ));
  const deckGrid = el("div", "card-grid deck-grid");
  ids.forEach((id, idx) => {
    const card = cardsById.get(id);
    if (!card) {
      deckGrid.appendChild(el("div", "card-cell", `Unknown card ${id}`));
      return;
    }
    const cell = el("div", "card-cell");
    const inDeck = ids.filter((x) => x === id).length;
    cell.appendChild(cardTile(card, {
      count: counts[id],
      owned: counts[id] > 0,
      badge: idx === 0 ? "SC" : undefined,
      countText: `${inDeck} / ${counts[id]}`,
      onClick: () => openCardDetail(card, abilitiesByName, {
        allCards,
        onOpenCard: (other) => openCardDetail(other, abilitiesByName, { allCards }),
        count: counts[id],
        offlineRank: state.characterFile.offlineRankFor(card.id, card.rank),
      }),
    }));
    deckGrid.appendChild(cell);
  });
  deckCol.appendChild(deckGrid);
  cols.appendChild(deckCol);

  const availCol = el("div", "avail-col");
  availCol.appendChild(el("h3", null, "Available cards"));
  availCol.appendChild(el(
    "p",
    "hint",
    "Only cards this character holds - the only ones the game would let into a deck."
  ));
  const availGrid = el("div", "card-grid avail-grid");
  const repaintAvail = (rebuild = false) => {
    if (rebuild) { renderSection(); return; }
    availGrid.replaceChildren();
    const shown = allCards.filter((card) => counts[card.id] > 0 && cardMatches(card, counts[card.id], state.deckFilters));
    if (!shown.length) {
      availGrid.appendChild(el("p", "hint", "No cards in this character's collection match these filters."));
      return;
    }
    for (const card of shown) {
      const cell = el("div", "card-cell");
      cell.appendChild(cardTile(card, {
        count: counts[card.id],
        owned: true,
        onClick: () => openCardDetail(card, abilitiesByName, {
          allCards,
          onOpenCard: (other) => openCardDetail(other, abilitiesByName, { allCards }),
          count: counts[card.id],
          offlineRank: state.characterFile.offlineRankFor(card.id, card.rank),
        }),
      }));
      availGrid.appendChild(cell);
    }
  };
  availCol.appendChild(buildFilterBar({
    filters: state.deckFilters,
    abilities: allAbilities,
    costs: [...new Set(allCards.map((x) => String(x.cost)))].sort(),
    onChange: repaintAvail,
    showOwnership: false,
  }));
  availCol.appendChild(availGrid);
  cols.appendChild(availCol);

  sectionContentEl.appendChild(cols);
  repaintAvail();
}

// ---------- download ----------

document.getElementById("download-button").addEventListener("click", () => {
  const charFile = state.files.find((f) => f.dataType === GciDataType.EP3_CHARACTER);
  if (!charFile) return;
  const encrypted = encryptGciCharacterData(state.decrypted, state.seed);
  const outBytes = charFile.bytes.slice();
  const outGci = new GciFile(outBytes);
  outGci.setDataSection(encrypted);
  outGci.recomputeChecksum();
  const name = state.sourceFileName?.replace(/(\.gci)?$/i, "-edited.gci") ?? "ep3-character-edited.gci";
  downloadBytes(outBytes, name);
});

document.getElementById("clear-files-button").addEventListener("click", () => {
  if (state.characterFile && !confirm("Discard loaded files and any edits you haven't downloaded?")) return;
  state.files = [];
  state.characterFile = null;
  state.decrypted = null;
  state.seed = null;
  editorEl.hidden = true;
  statusEl.textContent = "";
  errorEl.textContent = "";
  renderLoadedFiles();
});

document.getElementById("glossary-button").addEventListener("click", async () => {
  await cardsReady;
  openAbilityGlossary(abilitiesByName);
});

document.getElementById("back-button").addEventListener("click", () => {
  window.location.href = "./index.html";
});

// ---------- drop zone ----------

dropZone.addEventListener("click", () => fileInput.click());
dropZone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); }
});
fileInput.addEventListener("change", async () => {
  await cardsReady;
  handleFiles(Array.from(fileInput.files));
});
dropZone.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("dragover"); });
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
dropZone.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");
  await cardsReady;
  handleFiles(Array.from(e.dataTransfer.files));
});
