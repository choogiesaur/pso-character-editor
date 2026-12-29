// Episode III card/deck editor page. Loads a PSO3_SYSTEM + PSO3_CHARACTER
// pair, decrypts with the same GameCube save cipher Episodes I & II use, and
// edits the card collection through src/ep3Character.js.

import { GciFile, GciSystemFile, GciDataType, decryptGciCharacterData, encryptGciCharacterData } from "../src/gci.js";
import { Ep3CharacterFileView, NUM_CARD_IDS, NUM_DECKS } from "../src/ep3Character.js";
import {
  el,
  cardTile,
  buildFilterBar,
  makeFilterState,
  cardMatches,
  openCardDetail,
  openAbilityGlossary,
  openDialog,
  CARD_COLORS,
  cardColors,
  isCollectable,
  cardEquipRestriction,
  scCanEquip,
} from "./ep3Cards.js";
import { verifyDeck, deckErrorText, DeckError, shortfallForDecks, DECK_VERIFY_SLOTS } from "../src/ep3DeckRules.js";
import {
  rareTokenBudget,
  trimRareCardsToFit,
  headroomForCard,
  isTokenBackedRank,
  buildRareTokens,
  RARE_TOKEN_SLOTS,
} from "../src/ep3RareTokens.js";

import { SlotGame } from "../src/characterSlot.js";
import { renderSlotActions } from "./slotActions.js";
import { replaceSaveOnCard } from "../src/gcCardSaves.js";
import { scanMemoryCard, describeMemoryCard, noSaveMessage, memoryCardPicker, editedCardName } from "./memoryCard.js";

const dropZone = document.getElementById("drop-zone");
const fileInput = document.getElementById("file-input");
const loadedFilesList = document.getElementById("loaded-files-list");
const statusEl = document.getElementById("load-status");
const errorEl = document.getElementById("load-error");
const editorEl = document.getElementById("editor");
const charTabsEl = document.getElementById("char-tabs");
const sectionContentEl = document.getElementById("section-content");

const state = {
  files: [], // { name, bytes, gci, dataType }, or { name, bytes, card } for a memory card image
  source: null, // { bytes, cardSource }: the .gci being edited, and the card it came off (if any)
  seed: null,
  characterFile: null,
  decrypted: null,
  sourceFileName: null,
  selectedSlot: 0,
  selectedSection: "details",
  selectedDeck: 0,
  cardFilters: makeFilterState(),
  cardSort: "type",
  deckFilters: makeFilterState(),
};

let allCards = [];
let cardsById = new Map();
let allAbilities = [];
let abilitiesByName = new Map();
// Card id -> real in-game catalog position, for the 508 of 532 collectable
// cards it's known for (every ITEM/ACTION/CREATURE/ASSIST card - found as a
// literal array in the game's own executable, see docs/reference/README.md).
// SC cards and non-collectable cards were never going to be in it - they
// don't have a catalog position to find.
let gameOrderById = new Map();

const cardsReady = Promise.all([
  fetch("./data/ep3-cards.json").then((r) => (r.ok ? r.json() : [])).catch(() => []),
  fetch("./data/ep3-abilities.json").then((r) => (r.ok ? r.json() : [])).catch(() => []),
  fetch("./data/ep3-card-order.json").then((r) => (r.ok ? r.json() : [])).catch(() => []),
]).then(([cards, abilities, order]) => {
  allCards = cards.slice().sort((a, b) => a.id - b.id);
  cardsById = new Map(allCards.map((c) => [c.id, c]));
  gameOrderById = new Map(order.map((e) => [e.id, e.position]));
  allAbilities = abilities.slice().sort((a, b) => a.name.localeCompare(b.name));
  // Cards spell some abilities inconsistently ("Tech x2" / "Tech X2"), so the
  // glossary carries the alternates as aliases and every spelling resolves.
  abilitiesByName = new Map();
  for (const a of allAbilities) {
    abilitiesByName.set(a.name, a);
    for (const alias of a.aliases ?? []) abilitiesByName.set(alias, a);
  }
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
    const card = scanMemoryCard(bytes, GciDataType.EP3_CHARACTER);
    if (card) {
      // A card supplies both files itself, so it replaces whatever was loaded.
      state.files = [{ name: file.name, bytes, card }];
      continue;
    }
    const sniffed = sniff(bytes);
    if (!sniffed) {
      errorEl.textContent = `${file.name} doesn't look like a .gci save file or a memory card image.`;
      continue;
    }
    state.files = state.files.filter((f) => f.name !== file.name && !f.card);
    state.files.push({ name: file.name, bytes, ...sniffed });
  }
  renderLoadedFiles();
  tryLoad();
}

function renderLoadedFiles() {
  loadedFilesList.replaceChildren();
  for (const f of state.files) {
    const label = f.card ? describeMemoryCard(f.card)
      : f.dataType === GciDataType.EP3_CHARACTER ? "Episode III character"
      : f.dataType === GciDataType.SYSTEM ? "system"
      : f.dataType;
    const row = el("div", "loaded-file");
    row.appendChild(el("span", null, `${f.name} — ${label}`));
    const picker = f.card && memoryCardPicker(f.card, tryLoad);
    if (picker) row.appendChild(picker);
    loadedFilesList.appendChild(row);
  }
  dropZone.classList.toggle("has-files", state.files.length > 0);
}

function tryLoad() {
  const cardFile = state.files.find((f) => f.card);
  if (cardFile) {
    loadFromCard(cardFile);
    return;
  }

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
    openCharacter(charFile.gci, seed, charFile.name, { bytes: charFile.bytes, cardSource: null });
  } catch (e) {
    errorEl.textContent = `Couldn't decrypt: ${e.message}. Are these two files from the same memory card?`;
    editorEl.hidden = true;
  }
}

function loadFromCard({ name, bytes, card }) {
  const save = card.saves[card.selected];
  try {
    if (!save) throw new Error(noSaveMessage(card));
    if (save.seed === null) {
      throw new Error(`Found ${save.filename}, but no system file on this card decrypts it (PSO3_SYSTEM is missing or doesn't match).`);
    }
    openCharacter(new GciFile(save.bytes), save.seed, name, { bytes: save.bytes, cardSource: { imageBytes: bytes, save } });
    statusEl.textContent += " The download is the whole memory card, with only this save changed.";
  } catch (e) {
    statusEl.textContent = "";
    errorEl.textContent = e.message;
    state.characterFile = null;
    editorEl.hidden = true;
  }
}

function openCharacter(gci, seed, sourceFileName, source) {
  const decrypted = decryptGciCharacterData(gci.dataSection, seed);
  const characterFile = new Ep3CharacterFileView(decrypted);

  state.seed = seed;
  state.decrypted = decrypted;
  state.characterFile = characterFile;
  state.sourceFileName = sourceFileName;
  state.source = source;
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
  document.getElementById("download-button").textContent = source.cardSource ? "Download edited memory card" : "Download edited .gci";
  renderSection();
}

// ---------- rendering ----------

// Empty slots are listed so a character can be imported into them, but only the
// first four: the file has room for seven, and no save seen so far uses more.
const EMPTY_SLOTS_SHOWN = 4;

function renderCharTabs() {
  charTabsEl.replaceChildren();
  state.characterFile.characters.forEach((c, i) => {
    if (c.isEmpty && i >= EMPTY_SLOTS_SHOWN) return;
    const b = el("button", c.isEmpty ? "char-tab empty" : "char-tab", c.isEmpty ? `Slot ${i + 1}` : `${i + 1}: ${c.name.text || "(unnamed)"}`);
    if (i === state.selectedSlot) b.classList.add("active");
    b.addEventListener("click", () => {
      state.selectedSlot = i;
      state.selectedDeck = 0;
      renderCharTabs();
      renderSection();
    });
    charTabsEl.appendChild(b);
  });

  renderSlotActions(document.getElementById("slot-actions"), {
    game: SlotGame.EP3,
    character: state.characterFile.character(state.selectedSlot),
    slot: state.selectedSlot,
    download: downloadBytes,
    onImported: () => {
      state.selectedDeck = 0;
      renderCharTabs();
      renderSection();
    },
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
  if (c.isEmpty) {
    sectionContentEl.appendChild(el("p", "hint warning", "This slot is empty. Import a character to fill it."));
    return;
  }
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
  const collectableColors = CARD_COLORS.filter((colour) =>
    allCards.some((card) => isCollectable(card) && cardColors(card).includes(colour))
  );

  sectionContentEl.appendChild(el(
    "p",
    "hint",
    "Cards ranked S, SS or E are tracked by a token list as well as by their count \u2014 the game recounts " +
      `them from it \u2014 so editing one here rewrites both. The list holds ${RARE_TOKEN_SLOTS} tokens, one per ` +
      "copy, which is the hard limit on how many rare cards a collection can claim."
  ));

  const rerender = (rebuild = false) => {
    if (rebuild) { renderSection(); return; }
    paint();
  };
  // Rank/Type/Cost/Chains-on, Order and the bulk actions are all rows of the
  // same filter bar, so they share its spacing rather than the last two
  // sitting outside it with no gap between them at all.
  const filterBar = buildFilterBar({
    filters: state.cardFilters,
    abilities: allAbilities,
    costs,
    colors: collectableColors,
    onChange: rerender,
  });
  sectionContentEl.appendChild(filterBar);

  const summary = el("p", "status");

  const sortRow = el("div", "filter-row");
  sortRow.appendChild(el("span", "filter-label", "Order"));
  const sortSelect = document.createElement("select");
  for (const [value, label] of [
    ["game", "Game order"],
    ["type", "Card type, then number"],
    ["number", "Card number"],
    ["name", "Name"],
  ]) {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    if (state.cardSort === value) o.selected = true;
    sortSelect.appendChild(o);
  }
  sortSelect.addEventListener("change", () => { state.cardSort = sortSelect.value; paint(); });
  sortRow.appendChild(sortSelect);
  filterBar.appendChild(sortRow);

  // The game groups the collection by card type - every sword item together,
  // every cane together - which is why plain card-number order reads as
  // shuffled next to the game's own list.
  const TYPE_ORDER = ["HUNTERS_SC", "ARKZ_SC", "ITEM", "CREATURE", "ACTION", "ASSIST"];
  const sortCards = (list) => {
    const order = state.cardSort ?? "type";
    const copy = [...list];
    if (order === "number") return copy.sort((a, b) => a.id - b.id);
    if (order === "name") return copy.sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
    if (order === "game") {
      // Cards with no confirmed catalog position (SC cards, which the game
      // shows via the character roster rather than this catalog, and
      // non-collectable cards, which can't appear in a collection at all)
      // sort after every card that does, by id among themselves - there's
      // no real position to approximate for them.
      return copy.sort((a, b) => {
        const pa = gameOrderById.get(a.id);
        const pb = gameOrderById.get(b.id);
        if (pa !== undefined && pb !== undefined) return pa - pb;
        if (pa !== undefined) return -1;
        if (pb !== undefined) return 1;
        return a.id - b.id;
      });
    }
    return copy.sort((a, b) => {
      const ta = TYPE_ORDER.indexOf(a.type);
      const tb = TYPE_ORDER.indexOf(b.type);
      if (ta !== tb) return ta - tb;
      const ca = (a.class ?? "").localeCompare(b.class ?? "");
      if (ca !== 0) return ca;
      return a.id - b.id;
    });
  };

  const bulk = el("div", "filter-row");
  const rankFor = (id) => cardsById.get(id)?.rank;

  // The game recounts rare cards from the token list, so writing counts alone
  // leaves rare edits to be undone the next time it recounts. Rebuilding the
  // tokens to match is what makes them stick.
  const commitCounts = () => {
    c.setCardCounts(counts);
    c.setRareTokens(buildRareTokens(counts, rankFor));
  };

  // A story character card is the player's own character in the deck's SC
  // slot; holding several copies of one is meaningless, and the game only
  // ever gives you one.
  const isStoryCharacter = (card) => card.type === "HUNTERS_SC" || card.type === "ARKZ_SC";
  // Boss/unused entries and the "???" slots aren't obtainable, so their counts
  // are shown for reference but not editable.
  const isUncollectable = (card) =>
    Boolean(card.placeholderArt) || Boolean(card.playerCharacterSlot) ||
    Boolean(card.bossOnlyColors) || Boolean(card.bossCreature) || Boolean(card.bossLocked);
  const maxCopiesFor = (card) => (isUncollectable(card) ? 0 : isStoryCharacter(card) ? 1 : 99);

  const applyToVisible = (fn, confirmText) => {
    const visible = allCards.filter((card) => cardMatches(card, counts[card.id], state.cardFilters));
    if (!visible.length) return;
    if (confirmText && !confirm(`${confirmText} (${visible.length} cards shown)`)) return;
    for (const card of visible) {
      if (isUncollectable(card)) continue;
      counts[card.id] = Math.min(fn(counts[card.id]), maxCopiesFor(card));
    }
    // Rare cards cost a token each and the game only has 450 slots, so a bulk
    // edit that ignores the budget overruns the array into the decks. Trim
    // back rather than write a save the game will mangle on load.
    const trimmed = trimRareCardsToFit(counts, rankFor);
    commitCounts();
    paint();
    if (trimmed > 0) {
      alert(
        `Rare cards (ranks S, SS and E) are limited to ${RARE_TOKEN_SLOTS} copies in total, because the game ` +
          `stores one token per copy and only has room for ${RARE_TOKEN_SLOTS}.\n\n` +
          `${trimmed} ${trimmed === 1 ? "copy was" : "copies were"} trimmed to stay inside that limit. ` +
          "Double check the rare cards that you wanted are in the collection."
      );
    }
  };
  // The quantity sits inside the control, so it reads as one instruction:
  // "Give [3] of each shown". A select can't live inside a <button>, so the
  // group is a button-styled row that acts as one, ignoring clicks that land
  // on the select itself.
  const giveCount = document.createElement("select");
  for (let n = 1; n <= 10; n++) {
    const o = document.createElement("option");
    o.value = String(n);
    o.textContent = String(n);
    giveCount.appendChild(o);
  }
  giveCount.setAttribute("aria-label", "How many copies to give");

  const give = () => {
    const want = Number(giveCount.value);
    applyToVisible(
      (n) => Math.max(n, want),
      `Give every card currently shown at least ${want} ${want === 1 ? "copy" : "copies"}?`
    );
  };
  const giveEach = el("div", "secondary bulk-give");
  giveEach.setAttribute("role", "button");
  giveEach.tabIndex = 0;
  giveEach.appendChild(el("span", null, "Give"));
  giveEach.appendChild(giveCount);
  giveEach.appendChild(el("span", null, "of each shown"));
  giveEach.addEventListener("click", (e) => { if (e.target !== giveCount) give(); });
  giveEach.addEventListener("keydown", (e) => {
    if (e.target === giveCount) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); give(); }
  });
  const zeroEach = el("button", "secondary", "Remove all shown");
  zeroEach.type = "button";
  zeroEach.addEventListener("click", () => applyToVisible(() => 0, "Remove every card currently shown from the collection?"));
  bulk.append(giveEach, zeroEach);
  filterBar.appendChild(bulk);

  // The game verifies every deck against the collection when the save loads,
  // and deletes any deck that fails - so lowering a count here can destroy a
  // deck the user never touched, with no warning from the game beyond "The
  // corrupt or compromised Deck has been deleted."
  const deckWarning = el("div", "deck-warning");
  sectionContentEl.appendChild(deckWarning);

  const deckCardLists = () =>
    c.decks.map((d) => [...d.cardIds]).filter((ids) => ids.length);

  const rareBudgetLine = el("p", "status");
  sectionContentEl.appendChild(rareBudgetLine);

  function paintRareBudget() {
    const { used, capacity, over } = rareTokenBudget(counts, rankFor);
    rareBudgetLine.textContent =
      `Rare cards (S, SS, E): ${used} of ${capacity} token slots used.` +
      (over ? ` ${over} over \u2014 the game will overrun this into your decks.` : "");
    rareBudgetLine.classList.toggle("error", over > 0);
  }

  function paintDeckWarning() {
    deckWarning.replaceChildren();
    const definitionFor = (id) => cardsById.get(id);
    const broken = [];
    c.decks.forEach((d, i) => {
      const ids = [...d.cardIds];
      if (!ids.length) return;
      const { code, cardId } = verifyDeck(ids, definitionFor, counts);
      if (code !== 0) broken.push({ index: i, name: d.name?.text ?? `Deck ${i + 1}`, code, cardId });
    });
    deckWarning.hidden = broken.length === 0;
    if (!broken.length) return;

    deckWarning.appendChild(el(
      "p",
      "deck-warning-head",
      `${broken.length} ${broken.length === 1 ? "deck" : "decks"} would be deleted by the game as corrupt.`
    ));
    const list = el("ul", "deck-warning-list");
    for (const b of broken) {
      const card = cardsById.get(b.cardId);
      const where = card ? ` \u2014 ${card.name} (#${b.cardId})` : "";
      list.appendChild(el("li", null, `${b.name}: ${deckErrorText(b.code)}${where}`));
    }
    deckWarning.appendChild(list);

    const short = shortfallForDecks(deckCardLists(), counts);
    if (short.length) {
      const missing = short.reduce((n, s) => n + (s.need - s.held), 0);
      const fix = el("button", "secondary", `Top up collection for decks (${short.length} cards, ${missing} copies)`);
      fix.type = "button";
      fix.addEventListener("click", () => {
        for (const s2 of short) counts[s2.cardId] = Math.max(counts[s2.cardId], s2.need);
        const trimmed = trimRareCardsToFit(counts, rankFor, 3);
        commitCounts();
        paint();
        if (trimmed > 0) {
          alert(`${trimmed} rare copies were trimmed elsewhere to stay inside the ${RARE_TOKEN_SLOTS}-token limit.`);
        }
      });
      deckWarning.appendChild(fix);
    } else {
      deckWarning.appendChild(el(
        "p",
        "hint",
        "This isn't a quantity problem, so adjusting counts won't fix it."
      ));
    }
  }

  sectionContentEl.appendChild(summary);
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
    "Boss, NPC and unused entries. Either the game gives them a shared placeholder plate instead of artwork of " +
      "their own, or they link on brown, grey or white \u2014 connection colours no collectable card carries. " +
      "None of them can be dropped."
  );
  const bossGrid = el("div", "card-grid");

  uncollectable.append(slotHead, slotNote, slotGrid, bossHead, bossNote, bossGrid);
  sectionContentEl.appendChild(uncollectable);

  // Only cards the player can actually obtain are counted - boss, unused and
  // character-slot entries would otherwise inflate the total against a
  // denominator nobody can ever reach.
  const obtainable = allCards.filter((card) => !isUncollectable(card));

  function paint() {
    let distinct = 0;
    let total = 0;
    for (const card of obtainable) {
      if (counts[card.id] > 0) { distinct++; total += counts[card.id]; }
    }
    const shown = allCards.filter((card) => cardMatches(card, counts[card.id], state.cardFilters));
    const shownObtainable = shown.filter((card) => !isUncollectable(card)).length;
    summary.textContent =
      `${distinct} of ${obtainable.length} cards collected, ${total} copies total \u2014 showing ${shownObtainable}.`;

    const slots = shown.filter((card) => card.playerCharacterSlot);
    const boss = shown.filter(
      (card) => !card.playerCharacterSlot &&
        (card.placeholderArt || card.bossOnlyColors || card.bossCreature || card.bossLocked)
    );
    const normal = shown.filter((card) => !isUncollectable(card));

    paintRareBudget();
    paintDeckWarning();

    grid.replaceChildren();
    slotGrid.replaceChildren();
    bossGrid.replaceChildren();
    for (const card of sortCards(slots)) slotGrid.appendChild(cardCell(card));
    for (const card of sortCards(boss)) bossGrid.appendChild(cardCell(card));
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
    for (const card of sortCards(normal)) grid.appendChild(cardCell(card));
  }

  function cardCell(card) {
    const count = counts[card.id];
    const cell = el("div", "card-cell");
    if (count <= 0) cell.classList.add("unowned");
    cell.appendChild(cardTile(card, {
      count,
      owned: count > 0,
      countText: "",
      onClick: () => openCardDetail(card, abilitiesByName, {
        allCards,
        onOpenCard: (other) => openCardDetail(other, abilitiesByName, { allCards }),
        count,
        offlineRank: state.characterFile.offlineRankFor(card.id, card.rank),
      }),
    }));
    const row = el("div", "card-cell-controls");
    row.appendChild(el("span", "qty-label", "Qty:"));
    // A <select> with a 0..99 option list here was ~100 DOM nodes per card,
    // rebuilt on every keystroke in the search box across every visible
    // card (500+ cards unfiltered) - a real, measured stall (~180ms for the
    // first character typed). A number input carries the same 0..ceiling
    // range without enumerating it, at one node instead of ~100.
    const input = document.createElement("input");
    input.type = "number";
    const ceiling = maxCopiesFor(card);
    input.min = "0";
    // The stored value can sit above the ceiling on a save edited elsewhere;
    // the max attribute is just a spinner/scroll-wheel hint, so it's raised
    // to fit rather than hiding that the count is already over it.
    input.max = String(Math.max(ceiling, count));
    input.disabled = isUncollectable(card);
    if (input.disabled) input.title = "This card can't be collected in game.";
    input.value = String(count);
    input.className = "count-input";
    input.setAttribute("aria-label", `Copies of ${card.name}`);
    input.addEventListener("change", () => {
      const asked = Math.max(0, Math.min(maxCopiesFor(card), Number(input.value) | 0));
      const limit = headroomForCard(counts, rankFor, card.id);
      counts[card.id] = Math.min(asked, limit);
      commitCounts();
      paint();
      if (asked > limit) {
        alert(
          `${card.name} is rank ${card.rank}, so the game stores one token per copy and has room for ` +
            `${RARE_TOKEN_SLOTS} rare copies in total. With the rest of this collection there's room for ${limit}.`
        );
      }
    });
    row.appendChild(input);
    cell.appendChild(row);
    return cell;
  }
  paint();
}

// ---------- decks ----------

// Type/sub-type labels and colors for the deck composition bars. The SC card
// (deck slot 0) is never part of these - it's fixed and excluded from the
// 30-card limit, so it isn't "composition" in the sense being measured here.
//
// Fixed left-to-right order (weapon, action, assist, creature) rather than
// sorting by count, so the bar reads the same way deck to deck; the two bars
// share it (sub-types grouped under their parent type) so the type bar and
// the sub-type bar directly below it line up as one shape.
const DECK_TYPE_ORDER = ["ITEM", "ACTION", "ASSIST", "CREATURE"];
const DECK_TYPE_META = {
  ITEM: { label: "Weapon", color: "#5fa86b" },
  ACTION: { label: "Action", color: "#dd9a8e" },
  ASSIST: { label: "Assist", color: "#dcc84f" },
  CREATURE: { label: "Creature", color: "#6f8fbf" },
};
const DECK_CLASS_BY_TYPE = {
  ITEM: ["SWORD_ITEM", "GUN_ITEM", "CANE_ITEM", "MAG_ITEM", "GUARD_ITEM"],
  ACTION: ["ATTACK_ACTION", "DEFENSE_ACTION", "BOSS_ATTACK_ACTION", "CONNECT_ONLY_ATTACK_ACTION", "TECH", "PHOTON_BLAST"],
  ASSIST: ["ASSIST"],
  CREATURE: ["A_BEAST_CREATURE", "MACHINE_CREATURE", "NATIVE_CREATURE", "DARK_CREATURE"],
};
// Each sub-type is a shade of its parent type's colour - darkest to lightest
// within a type, so the sub-type bar reads as "the same colour, broken down"
// rather than an unrelated palette.
// None of these may equal their parent type's own colour above - a shade
// list built by spreading light-to-dark around the type's base colour can
// land exactly on it as one of the middle stops (Cane/Weapon, Boss Attack/
// Action and Native/Creature all did, until every value here was re-checked
// against its parent).
const DECK_CLASS_META = {
  SWORD_ITEM: { label: "Sword", color: "#2a5c38" },
  GUN_ITEM: { label: "Gun", color: "#3f7d4f" },
  CANE_ITEM: { label: "Cane", color: "#6bbf78" },
  MAG_ITEM: { label: "Mag", color: "#96d29f" },
  GUARD_ITEM: { label: "Shield", color: "#c3e8c9" },
  ATTACK_ACTION: { label: "Attack", color: "#9c4f40" },
  DEFENSE_ACTION: { label: "Defense", color: "#b96a5a" },
  BOSS_ATTACK_ACTION: { label: "Boss Attack", color: "#d68877" },
  CONNECT_ONLY_ATTACK_ACTION: { label: "Connect-only", color: "#eab19f" },
  TECH: { label: "Tech", color: "#f4cec2" },
  PHOTON_BLAST: { label: "Photon Blast", color: "#7a3226" },
  ASSIST: { label: "Assist", color: "#dcc84f" },
  DARK_CREATURE: { label: "Dark", color: "#2c3c5e" },
  A_BEAST_CREATURE: { label: "A.Beast", color: "#3f5a86" },
  MACHINE_CREATURE: { label: "Machine", color: "#5478a8" },
  NATIVE_CREATURE: { label: "Native", color: "#8fb0d9" },
};

// A segment's own label lives inside it, but a small slice can't fit
// "Weapon · 18 cards" - it degrades through shorter forms (dropping the
// unit word, then the name) down to nothing, the title attribute always
// carrying the full detail, percentage included, on hover. Which form
// actually fits depends on the label's own length as well as the segment's
// width, so this is decided by measuring the real rendered text (see
// fitSegmentLabels) rather than guessing from a percentage cutoff - a
// percentage threshold can't tell "Gun" and "Boss Attack" apart.
function compSeg(n, meta, total) {
  const pct = total ? (n / total) * 100 : 0;
  const seg = el("div", "comp-seg");
  seg.style.width = `${pct}%`;
  seg.style.background = meta.color;
  seg.title = `${meta.label}: ${n} (${pct.toFixed(0)}%)`;
  seg._labelForms = [
    `${meta.label} · ${n} ${n === 1 ? "card" : "cards"}`,
    `${meta.label} · ${n}`,
    String(n),
  ];
  return seg;
}

// Runs once the bars are actually in the document (their width isn't known
// before then): for each segment, tries its label forms longest first and
// keeps the first one that doesn't overflow, leaving the segment blank if
// even the bare count doesn't fit.
function fitSegmentLabels(root) {
  for (const seg of root.querySelectorAll(".comp-seg")) {
    const forms = seg._labelForms;
    if (!forms) continue;
    for (const form of forms) {
      const label = el("span", "comp-seg-label", form);
      seg.appendChild(label);
      if (label.scrollWidth <= seg.clientWidth) break;
      seg.removeChild(label);
    }
  }
}

// The type bar and the sub-type bar directly below it, drawn with no gap so
// they read as one connected shape - both are scaled to the same total and
// walked in the same type-then-subtype order, so a type's segment always
// sits directly above its own sub-type segments.
function deckCompositionBars(typeCounts, classCounts, total) {
  const wrap = el("div", "comp-bars");
  const typeBar = el("div", "comp-bar comp-bar-type");
  for (const key of DECK_TYPE_ORDER) {
    const n = typeCounts.get(key) ?? 0;
    if (n > 0) typeBar.appendChild(compSeg(n, DECK_TYPE_META[key], total));
  }
  // Walked per parent type, not as one flat list, so the last sub-type
  // segment of each type can be marked - the divider belongs at a type
  // boundary (Mag | Attack), not between every sub-type (Sword | Mag are
  // both still Weapon).
  const classBar = el("div", "comp-bar comp-bar-class");
  for (const typeKey of DECK_TYPE_ORDER) {
    let lastSeg = null;
    for (const classKey of DECK_CLASS_BY_TYPE[typeKey]) {
      const n = classCounts.get(classKey) ?? 0;
      if (n > 0) {
        lastSeg = compSeg(n, DECK_CLASS_META[classKey], total);
        classBar.appendChild(lastSeg);
      }
    }
    if (lastSeg) lastSeg.classList.add("comp-seg-type-end");
  }
  wrap.append(typeBar, classBar);
  return wrap;
}

// A sequential blue scale rather than a categorical palette - cost is a
// number, not a kind of card, so the bar should read as a gradient (cheap to
// expensive) rather than implying costs are unrelated categories.
function costColor(index, count) {
  const t = count <= 1 ? 0 : index / (count - 1);
  return `hsl(213, 50%, ${78 - t * 40}%)`;
}

function costBar(bodyCards) {
  const wrap = el("div", "cost-block");
  const costs = bodyCards.map((card) => card?.cost ?? 0);
  const avg = costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : 0;
  wrap.appendChild(el("p", "hint", `Average cost: ${avg.toFixed(2)} across ${costs.length} cards`));
  const hist = new Map();
  for (const cost of costs) hist.set(cost, (hist.get(cost) ?? 0) + 1);
  const sortedCosts = [...hist.keys()].sort((a, b) => a - b);
  const bar = el("div", "comp-bar cost-bar");
  // Spelling out "Cost N"/"cards" rather than showing two bare numbers is
  // the point here - which value is the price and which is the card count
  // shouldn't depend on remembering which one came first.
  sortedCosts.forEach((cost, i) => {
    const n = hist.get(cost);
    const meta = { label: `Cost ${cost}`, color: costColor(i, sortedCosts.length) };
    bar.appendChild(compSeg(n, meta, costs.length));
  });
  wrap.appendChild(bar);
  return wrap;
}

function deckStatsPanel(bodyCards) {
  const panel = el("div", "deck-stats");
  const typeCounts = new Map();
  const classCounts = new Map();
  for (const card of bodyCards) {
    typeCounts.set(card.type, (typeCounts.get(card.type) ?? 0) + 1);
    classCounts.set(card.class, (classCounts.get(card.class) ?? 0) + 1);
  }
  panel.appendChild(el("p", "deck-stats-label", "Card types"));
  panel.appendChild(deckCompositionBars(typeCounts, classCounts, bodyCards.length));
  panel.appendChild(el("p", "deck-stats-label", "Card cost"));
  panel.appendChild(costBar(bodyCards));
  return panel;
}

// A deck slot is created by naming it and giving it an SC card - the game
// itself always has all 25 slots present, "empty" just means the first card
// id is 0 (see Ep3DeckView.isEmpty), so there's no real add/remove at the
// struct level, only picking an empty slot and filling it in or the reverse.
function openNewDeckDialog(c, emptyIndex) {
  // Not filtered to what the collection owns: verifyDeck (src/ep3DeckRules.js)
  // never checks ownership for the SC slot, only for the 30 cards under it,
  // so any real SC card is a legal choice regardless of the collection.
  const scCards = allCards
    .filter((card) => (card.type === "HUNTERS_SC" || card.type === "ARKZ_SC") && isCollectable(card))
    .sort((a, b) => a.id - b.id);
  openDialog((body, dismiss) => {
    const form = el("div", "new-deck-form");
    const nameInput = textInput("", () => {}, 10);
    form.appendChild(field("Deck name", nameInput));

    const scSelect = document.createElement("select");
    for (const [type, sideLabel] of [["HUNTERS_SC", "Hunters"], ["ARKZ_SC", "Arkz"]]) {
      const group = document.createElement("optgroup");
      group.label = sideLabel;
      for (const card of scCards.filter((sc) => sc.type === type)) {
        const o = document.createElement("option");
        o.value = String(card.id);
        o.textContent = card.name;
        group.appendChild(o);
      }
      scSelect.appendChild(group);
    }
    form.appendChild(field("Story character", scSelect));

    const actions = el("div", "dialog-actions");
    const createBtn = el("button", null, "Create deck");
    createBtn.type = "button";
    createBtn.addEventListener("click", () => {
      const deck = c.deck(emptyIndex);
      deck.name = nameInput.value.trim() || "New Deck";
      deck.setCardIds([Number(scSelect.value)]);
      state.selectedDeck = emptyIndex;
      dismiss();
      renderSection();
    });
    actions.appendChild(createBtn);
    form.appendChild(actions);
    body.appendChild(form);
  }, { title: "New deck" });
}

function renderDecks(c) {
  const decks = c.decks;
  const counts = c.cardCounts;
  const built = decks.map((d, i) => ({ deck: d, index: i })).filter((d) => !d.deck.isEmpty);
  const emptyIndex = decks.findIndex((d) => d.isEmpty);

  const newDeckBtn = el("button", "secondary", "New deck");
  newDeckBtn.type = "button";
  if (emptyIndex === -1) {
    newDeckBtn.disabled = true;
    newDeckBtn.title = `All ${NUM_DECKS} deck slots are already used.`;
  } else {
    newDeckBtn.addEventListener("click", () => openNewDeckDialog(c, emptyIndex));
  }

  if (!built.length) {
    sectionContentEl.appendChild(el("p", "hint", "This character has no saved decks."));
    sectionContentEl.appendChild(newDeckBtn);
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
  chooser.appendChild(newDeckBtn);
  sectionContentEl.appendChild(chooser);

  const deck = c.deck(state.selectedDeck);
  const ids = deck.cardIds;
  const definitionFor = (id) => cardsById.get(id);
  const maxBodyCards = DECK_VERIFY_SLOTS - 1;

  // Applies a candidate card-list to the deck, but only if the game would
  // still accept it - the same check newserv runs when a deck is loaded, so
  // this catches ownership/copy-limit/type-restriction problems before they
  // become a deck the game silently deletes.
  const tryWriteDeck = (newIds) => {
    if (newIds.length - 1 > maxBodyCards) {
      alert(`A deck can only hold ${maxBodyCards} cards plus its SC card.`);
      return;
    }
    const { code, cardId } = verifyDeck(newIds, definitionFor, counts);
    if (code !== 0) {
      const cardName = definitionFor(cardId)?.name ?? (cardId != null ? `#${cardId}` : "");
      alert(`That change would make this deck illegal: ${deckErrorText(code)}${cardName ? ` (${cardName})` : ""}.`);
      return;
    }
    deck.setCardIds(newIds);
    renderSection();
  };

  // Some ITEM cards are further restricted to specific SC characters (job,
  // gender and/or race - e.g. a rifle usable only by a Ranger-class SC).
  // The game enforces this in its own deck editor rather than as a
  // server-side deck check, so it's kept separate from verifyDeck above:
  // it only ever gates adding a card, never blocks removing or reordering
  // an existing one (which could otherwise strand an already-illegal card
  // from before this check existed).
  const scCard = definitionFor(ids[0]);
  const tryAddCard = (card) => {
    if (!scCanEquip(card, scCard)) {
      const rule = cardEquipRestriction(card);
      alert(
        `${card.name} can only be equipped by ${rule.text}, and ${scCard?.name ?? "this deck's SC"} doesn't qualify.`
      );
      return;
    }
    tryWriteDeck([...ids, card.id]);
  };

  // Same rules tryAddCard enforces, checked up front so the Add button can
  // disable itself instead of only failing after the click - a reason
  // string when adding would fail, null when it's fine.
  const whyCantAddCard = (card) => {
    if (!scCanEquip(card, scCard)) {
      const rule = cardEquipRestriction(card);
      return `Only ${rule.text} can equip this, and ${scCard?.name ?? "this deck's SC"} doesn't qualify.`;
    }
    const candidate = [...ids, card.id];
    if (candidate.length - 1 > maxBodyCards) {
      return `This deck is already at the ${maxBodyCards}-card limit.`;
    }
    const { code, cardId } = verifyDeck(candidate, definitionFor, counts);
    if (code !== 0) {
      const cardName = definitionFor(cardId)?.name ?? (cardId != null ? `#${cardId}` : "");
      return `${deckErrorText(code)}${cardName ? ` (${cardName})` : ""}.`;
    }
    return null;
  };

  // Two columns: the selected deck in the middle of the page, the character's
  // available cards down the right - the page's own left nav is the third.
  const cols = el("div", "deck-columns");

  const deckCol = el("div", "deck-col");
  const head = el("div", "deck-head");
  const titleRow = el("div", "deck-head-title-row");
  titleRow.appendChild(el("h3", null, deck.name.text || "(unnamed deck)"));
  const deleteDeckBtn = el("button", "secondary danger", "Delete deck");
  deleteDeckBtn.type = "button";
  deleteDeckBtn.addEventListener("click", () => {
    if (!confirm(`Delete "${deck.name.text || "this deck"}"? This can't be undone once the file is saved.`)) return;
    deck.clear();
    renderSection();
  });
  titleRow.appendChild(deleteDeckBtn);
  head.appendChild(titleRow);
  const playable = Math.max(0, ids.length - 1);
  head.appendChild(el("p", "hint", `Card Count ${playable}/30${deck.modified ? ` — last saved ${deck.modified}` : ""}`));
  deckCol.appendChild(head);

  const bodyCards = ids.slice(1).map(definitionFor).filter(Boolean);
  deckCol.appendChild(deckStatsPanel(bodyCards));

  deckCol.appendChild(el(
    "p",
    "hint",
    "The first entry is the story character (SC) card, which the game excludes from the 30-card limit and which " +
      "can't be reordered or removed here. Drag the other cards to reorder them; Remove takes a card out."
  ));
  const deckGrid = el("div", "card-grid deck-grid");
  // A single reusable placeholder that follows the pointer during a drag,
  // landing wherever the card would actually go if dropped there - dragover
  // and drop are handled on the grid itself (not per-cell) so the placeholder
  // can sit between any two cells, not just on top of one.
  const dragPlaceholder = el("div", "card-cell drag-placeholder");
  let dragFromIdx = null;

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
      actionLabel: idx === 0 ? undefined : "Remove",
      actionClass: "remove",
      onAction: idx === 0 ? undefined : () => {
        const newIds = [...ids];
        newIds.splice(idx, 1);
        tryWriteDeck(newIds);
      },
      onClick: () => openCardDetail(card, abilitiesByName, {
        allCards,
        onOpenCard: (other) => openCardDetail(other, abilitiesByName, { allCards }),
        count: counts[id],
        offlineRank: state.characterFile.offlineRankFor(card.id, card.rank),
      }),
    }));
    if (idx > 0) {
      cell.draggable = true;
      cell.addEventListener("dragstart", (e) => {
        dragFromIdx = idx;
        dragPlaceholder.style.height = `${cell.offsetHeight}px`;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(idx));
        cell.classList.add("dragging");
      });
      cell.addEventListener("dragend", () => {
        cell.classList.remove("dragging");
        dragPlaceholder.remove();
        dragFromIdx = null;
      });
    }
    deckGrid.appendChild(cell);
  });

  // The SC cell isn't draggable, so hovering it (or empty grid space past
  // the last card) leaves the placeholder wherever it already sat - it can
  // never land before slot 0.
  deckGrid.addEventListener("dragover", (e) => {
    if (dragFromIdx === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const target = e.target.closest(".card-cell");
    if (!target) { deckGrid.appendChild(dragPlaceholder); return; }
    if (target === dragPlaceholder || !target.draggable) return;
    const rect = target.getBoundingClientRect();
    const before = e.clientX < rect.left + rect.width / 2;
    deckGrid.insertBefore(dragPlaceholder, before ? target : target.nextSibling);
  });
  deckGrid.addEventListener("drop", (e) => {
    e.preventDefault();
    const fromIdx = dragFromIdx;
    const hadPlaceholder = dragPlaceholder.isConnected;
    let toBodyIdx = 0;
    if (hadPlaceholder) {
      for (const child of deckGrid.children) {
        if (child === dragPlaceholder) break;
        if (child.draggable) toBodyIdx++;
      }
    }
    dragPlaceholder.remove();
    if (fromIdx === null || !hadPlaceholder) return;
    const fromBody = fromIdx - 1;
    const insertAt = toBodyIdx > fromBody ? toBodyIdx - 1 : toBodyIdx;
    if (insertAt === fromBody) return;
    const body = ids.slice(1);
    const [moved] = body.splice(fromBody, 1);
    body.splice(insertAt, 0, moved);
    tryWriteDeck([ids[0], ...body]);
  });

  deckCol.appendChild(deckGrid);
  cols.appendChild(deckCol);

  const availCol = el("div", "avail-col");
  availCol.appendChild(el("h3", null, "Available cards"));
  availCol.appendChild(el(
    "p",
    "hint",
    "Only cards this character holds - the only ones the game would let into a deck. Add puts a card at the " +
      "end of the deck."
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
      const cantAddReason = whyCantAddCard(card);
      cell.appendChild(cardTile(card, {
        count: counts[card.id],
        owned: true,
        actionLabel: "Add",
        actionDisabled: cantAddReason !== null,
        actionDisabledReason: cantAddReason,
        onAction: () => tryAddCard(card),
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
    colors: CARD_COLORS.filter((colour) =>
      allCards.some((card) => isCollectable(card) && cardColors(card).includes(colour))
    ),
    onChange: repaintAvail,
    showOwnership: false,
  }));
  availCol.appendChild(availGrid);
  cols.appendChild(availCol);

  sectionContentEl.appendChild(cols);
  // The bars' segments only have a real pixel width once they're in the
  // document, so label-fitting runs here rather than while building them.
  fitSegmentLabels(cols);
  repaintAvail();
}

// ---------- download ----------

document.getElementById("download-button").addEventListener("click", () => {
  if (!state.characterFile) return;
  const { bytes, cardSource } = state.source;
  // Disabled pending investigation: unknown_a7 sits directly before the deck
  // array and may not be spare after all.
  // for (const character of state.characterFile.characters) {
  //   if (!character.isEmpty) character.recordProvenance();
  // }
  const encrypted = encryptGciCharacterData(state.decrypted, state.seed);
  const outBytes = bytes.slice();
  const outGci = new GciFile(outBytes);
  outGci.setDataSection(encrypted);
  outGci.recomputeChecksum();
  if (cardSource) {
    downloadBytes(replaceSaveOnCard(cardSource.imageBytes, cardSource.save, outBytes), editedCardName(state.sourceFileName));
    return;
  }
  const name = state.sourceFileName?.replace(/(\.gci)?$/i, "-edited.gci") ?? "ep3-character-edited.gci";
  downloadBytes(outBytes, name);
});

document.getElementById("clear-files-button").addEventListener("click", () => {
  if (state.characterFile && !confirm("Discard loaded files and any edits you haven't downloaded?")) return;
  state.files = [];
  state.characterFile = null;
  state.source = null;
  state.decrypted = null;
  state.seed = null;
  editorEl.hidden = true;
  statusEl.textContent = "";
  errorEl.textContent = "";
  renderLoadedFiles();
});

document.getElementById("glossary-button").addEventListener("click", async () => {
  await cardsReady;
  openAbilityGlossary(abilitiesByName, undefined, {
    allCards,
    onOpenCard: (card) => openCardDetail(card, abilitiesByName, { allCards }),
  });
});

document.getElementById("ranges-button").addEventListener("click", () => {
  window.location.href = "./ep3-ranges.html";
});

document.getElementById("back-button").addEventListener("click", () => {
  window.location.href = "./index.html";
});

// ---------- drop zone ----------

dropZone.addEventListener("click", (e) => {
  // The loaded-files list (and its save picker) sits inside the zone.
  if (e.target.closest(".loaded-files")) return;
  fileInput.click();
});
dropZone.addEventListener("keydown", (e) => {
  if (e.target !== dropZone) return;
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
