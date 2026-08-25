// Card browsing UI for the Episode III editor: the filter bar, the card grid,
// the card detail dialog and the ability glossary. Kept separate from ep3.js,
// which owns file loading and the save struct.

export const RANKS = ["E", "N1", "N2", "N3", "N4", "R1", "R2", "R3", "R4", "S", "SS"];
export const TYPES = ["HUNTERS_SC", "ARKZ_SC", "ITEM", "CREATURE", "ACTION", "ASSIST"];

const TYPE_LABELS = {
  HUNTERS_SC: "Hunters SC",
  ARKZ_SC: "Arkz SC",
  ITEM: "Item",
  CREATURE: "Creature",
  ACTION: "Action",
  ASSIST: "Assist",
};

export const typeLabel = (t) => TYPE_LABELS[t] ?? t ?? "";

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const pad3 = (id) => String(id).padStart(3, "0");

// The game draws a fixed-length row of cost pips and lights the first N, so a
// cheap card reads as cheap at a glance. 8 is the highest cost in the table.
const COST_PIP_SLOTS = 8;

// Artwork is extracted from a disc by tools/ep3-extract-card-images.py and is
// never shipped with this project, so every image is optional: on failure the
// tile keeps its text and just loses the picture.
export function cardImage(id, kind, className) {
  const img = document.createElement("img");
  img.className = className;
  img.loading = "lazy";
  img.alt = "";

  // Story-character cards have no full-size face of their own - the C_ series
  // carries the shared card back for them, so it isn't extracted as a face.
  // Fall back to the smaller card art, which every card does have.
  const sources = kind === "full"
    ? [`full/C_${pad3(id)}.png`, `face/L_${pad3(id)}.png`]
    : kind === "face"
      ? [`face/L_${pad3(id)}.png`]
      : [`thumb/M_${pad3(id)}.png`];
  let attempt = 0;
  const load = () => { img.src = `./data/ep3-cards/${sources[attempt]}`; };
  img.addEventListener("error", () => {
    attempt += 1;
    if (attempt < sources.length) load();
    else img.classList.add("missing");
  });
  load();
  return img;
}

// Boss/unused entries and the player's own "???" SC slots are real card IDs
// but nothing anyone can obtain, so they're left out of the browsing overlays.
export const isCollectable = (card) =>
  !card.placeholderArt && !card.playerCharacterSlot && !card.bossOnlyColors &&
  !card.bossCreature && !card.bossLocked;

// How a card behaves in battle - not just "does it attack": a card either
// attacks (and `hits` already says how many things), defends against one
// (a guard-type Action card, played on the opponent's turn), supports
// (an Assist card buffing self/team/everyone), or does neither (a mag,
// shield, or passive summoner creature - equipped/set but never itself
// acting). These are mutually exclusive by construction - confirmed against
// the whole table, not assumed.
export const TARGETING_KINDS = ["single", "multiple", "everyone", "block", "special", "passive"];
export const TARGETING_LABEL = {
  single: "Single target",
  multiple: "Multiple targets",
  everyone: "Everyone",
  block: "Block (defense)",
  special: "Special (assist)",
  passive: "Passive (no attack)",
};

export function cardTargeting(card) {
  if (card.hits) return card.hits;
  if (card.class === "DEFENSE_ACTION") return "block";
  if (card.type === "ASSIST") return "special";
  if (card.range || card.type === "ITEM" || card.type === "CREATURE") return "passive";
  return null;
}

// A full sentence for the card detail overlay's own description, rather
// than the short chip-style label above.
const TARGETING_SENTENCE = {
  single: "Attacks a single target.",
  multiple: "Attacks multiple targets.",
  everyone: "Attacks everyone.",
  block: "Blocks an attack - played in defense, not on your turn.",
  special: "An assist effect - doesn't attack.",
  passive: "Passive - equipped or set, but never attacks itself.",
};

export function cardTargetingSentence(card) {
  return TARGETING_SENTENCE[cardTargeting(card)] ?? null;
}

// ------------------------------------------------------------ SC equip rules

// The original game's 12 character classes - job, gender and race. A closed,
// unchanging set (this is Ep1&2's own class roster), so it's a plain lookup
// rather than something to parse rules out of.
const SC_CLASS_CODES = {
  HUmar: { job: "HU", gender: "male", race: "human" },
  HUnewearl: { job: "HU", gender: "female", race: "newman" },
  HUcast: { job: "HU", gender: "male", race: "android" },
  HUcaseal: { job: "HU", gender: "female", race: "android" },
  RAmar: { job: "RA", gender: "male", race: "human" },
  RAmarl: { job: "RA", gender: "female", race: "human" },
  RAcast: { job: "RA", gender: "male", race: "android" },
  RAcaseal: { job: "RA", gender: "female", race: "android" },
  FOmar: { job: "FO", gender: "male", race: "human" },
  FOmarl: { job: "FO", gender: "female", race: "human" },
  FOnewm: { job: "FO", gender: "male", race: "newman" },
  FOnewearl: { job: "FO", gender: "female", race: "newman" },
};

// An SC card's own flavour text is "<side letter> <ClassCode> <Job> <Race>",
// e.g. "H HUmar Hunter Human" - the class code is the reliable part to key
// off (one of the 12 above), rather than trusting the spelling of the job/
// race words written out after it for a human reader.
export function scClassInfo(card) {
  const code = card?.flavour?.split(" ")[1];
  return code ? SC_CLASS_CODES[code] ?? null : null;
}

// card.usability marks who a card's *effect* can target (SC/NOT_SC/FC/
// SAME_TEAM...) for Action/Assist cards, and separately - only ever on ITEM
// cards - which characters can equip it at all (job/gender/race). Only the
// second kind matters for deck legality; the rest govern who can be played
// on/by whom once the card is already in play, not whether it belongs in
// the deck. Every value actually appearing in the card table is covered
// here, hand-written rather than parsed - the table is small, finite and
// won't grow (the Ep3 card list is fixed), and a couple of entries don't
// even follow the same naming pattern as the rest (see the last one).
const SC_EQUIP_RULES = {
  HU_CLASS_SC: { text: "Hunter-class characters", test: (sc) => sc.job === "HU" },
  RA_CLASS_SC: { text: "Ranger-class characters", test: (sc) => sc.job === "RA" },
  FO_CLASS_SC: { text: "Force-class characters", test: (sc) => sc.job === "FO" },
  HU_OR_RA_CLASS_SC: { text: "Hunter or Ranger-class characters", test: (sc) => sc.job === "HU" || sc.job === "RA" },
  HU_OR_FO_CLASS_SC: { text: "Hunter or Force-class characters", test: (sc) => sc.job === "HU" || sc.job === "FO" },
  RA_OR_FO_CLASS_SC: { text: "Ranger or Force-class characters", test: (sc) => sc.job === "RA" || sc.job === "FO" },
  HUNTER_ANDROID_SC: { text: "Android characters", test: (sc) => sc.race === "android" },
  HUNTER_NON_ANDROID_SC: { text: "Non-android characters", test: (sc) => sc.race !== "android" },
  HUNTER_FEMALE_SC: { text: "Female characters", test: (sc) => sc.gender === "female" },
  HUNTER_HUMAN_FEMALE_SC: { text: "Human female characters", test: (sc) => sc.race === "human" && sc.gender === "female" },
  HUNTER_HUNEWEARL_CLASS_SC: {
    text: "HUnewearl characters",
    test: (sc) => sc.job === "HU" && sc.race === "newman" && sc.gender === "female",
  },
  HUNTER_HU_CLASS_ANDROID_SC: { text: "Hunter-class android characters", test: (sc) => sc.job === "HU" && sc.race === "android" },
  HUNTER_HU_CLASS_MALE_SC: { text: "Hunter-class male characters", test: (sc) => sc.job === "HU" && sc.gender === "male" },
  HUNTER_FO_CLASS_FEMALE_SC: { text: "Force-class female characters", test: (sc) => sc.job === "FO" && sc.gender === "female" },
  HUNTER_HU_OR_RA_CLASS_HUMAN_SC: {
    text: "Hunter or Ranger-class human characters",
    test: (sc) => (sc.job === "HU" || sc.job === "RA") && sc.race === "human",
  },
  HUNTER_NON_RA_CLASS_HUMAN_SC: { text: "Non-Ranger human characters", test: (sc) => sc.job !== "RA" && sc.race === "human" },
  HUNTER_NON_RA_CLASS_NON_NEWMAN_SC: {
    text: "Non-Ranger, non-newman characters",
    test: (sc) => sc.job !== "RA" && sc.race !== "newman",
  },
  HUNTER_RA_CLASS_ANDROID_SC: { text: "Ranger-class android characters", test: (sc) => sc.job === "RA" && sc.race === "android" },
  HUNTER_RA_CLASS_FEMALE_SC: { text: "Ranger-class female characters", test: (sc) => sc.job === "RA" && sc.gender === "female" },
  HUNTER_RA_CLASS_MALE_SC: { text: "Ranger-class male characters", test: (sc) => sc.job === "RA" && sc.gender === "male" },
  HUNTER_RA_OR_FO_CLASS_FEMALE_SC: {
    text: "Ranger or Force-class female characters",
    test: (sc) => (sc.job === "RA" || sc.job === "FO") && sc.gender === "female",
  },
  // Doesn't follow the "_CLASS_" naming the others use, but the same shape:
  // job, race and gender conditions ANDed together (not Force, not newman,
  // male - i.e. a male Hunter or Ranger, human or android).
  HUNTER_NON_NEWMAN_NON_FORCE_MALE_SC: {
    text: "Non-newman, non-Force male characters",
    test: (sc) => sc.race !== "newman" && sc.job !== "FO" && sc.gender === "male",
  },
};

export function cardEquipRestriction(card) {
  return SC_EQUIP_RULES[card.usability] ?? null;
}

// Whether the deck's own SC character can equip this card, per the card's
// own usability field - true for anything with no equip restriction (the
// vast majority of cards) or when the SC's class can't be determined (an
// unrecognized/placeholder SC shouldn't block on missing data).
export function scCanEquip(card, scCard) {
  const rule = cardEquipRestriction(card);
  if (!rule) return true;
  const sc = scClassInfo(scCard);
  return !sc || rule.test(sc);
}

// The non-equip usability values - who a card's effect can target, not who
// can equip it. Less certain ground than the equip rules above: the card
// table gives no distinct wording for FC vs NOT_SC (both appear on cards
// whose own text says "no effect against Story Characters" or "Story
// Characters cannot use this card"), so both read the same way here rather
// than asserting a difference between them that isn't evidenced anywhere.
const USABILITY_TARGETING_TEXT = {
  SC: "Only a Story Character",
  NOT_SC: "Not a Story Character",
  FC: "Not a Story Character",
  SAME_TEAM: "Same team only",
  SAME_TEAM_NOT_SAME_PLAYER: "A teammate, not yourself",
};

// A human-readable version of card.usability for display - the equip text
// above for a restricted ITEM card, otherwise the targeting text, otherwise
// null (NONE, or nothing recognized).
export function usabilityText(card) {
  const equip = cardEquipRestriction(card);
  if (equip) return equip.text;
  return USABILITY_TARGETING_TEXT[card.usability] ?? null;
}

// The nine connection colours, in the order the card table lists them. Cards
// link where an edge colour matches, so these are gameplay data, not styling.
export const CARD_COLORS = ["blue", "red", "yellow", "orange", "purple", "green", "brown", "gray", "white"];

// Every connection colour a card carries, on any edge, without duplicates.
export function cardColors(card) {
  const c = card.colors;
  if (!c) return [];
  return [...new Set([...(c.left ?? []), ...(c.right ?? []), ...(c.top ?? [])])];
}

// ---------------------------------------------------------------- filtering

export function makeFilterState() {
  return {
    search: "",
    ranks: new Set(),
    types: new Set(),
    costs: new Set(),
    colors: new Set(),
    ability: "",
    // A card is tagged with the game's own raw spelling, which isn't always
    // the ability's canonical glossary name - "A/T Swap Perm." on one card
    // where every other card that has it says "A/T Swap Perm". Matching only
    // `ability` against a card's tag would miss that card entirely, so the
    // filter also carries every spelling the selected ability answers to.
    abilityNames: null,
    targeting: new Set(),
    owned: "all",
  };
}

export function cardMatches(card, count, f) {
  if (f.owned === "owned" && count <= 0) return false;
  if (f.owned === "missing" && count > 0) return false;
  if (f.ranks.size && !f.ranks.has(card.rank)) return false;
  if (f.types.size && !f.types.has(card.type)) return false;
  if (f.costs.size && !f.costs.has(String(card.cost))) return false;
  // A colour filter asks "what can chain on this colour", so it matches the
  // colour on any edge rather than one particular side.
  if (f.colors.size && !cardColors(card).some((c) => f.colors.has(c))) return false;
  if (f.ability) {
    const names = f.abilityNames ?? new Set([f.ability]);
    if (!(card.abilities ?? []).some((a) => names.has(a.name))) return false;
  }
  if (f.targeting.size && !f.targeting.has(cardTargeting(card))) return false;
  if (f.search) {
    const q = f.search.toLowerCase();
    const hay = `${card.id} ${card.name} ${(card.abilities ?? []).map((a) => a.name).join(" ")}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

// A row of toggle chips; clicking one adds/removes it from `set`.
function chipRow(labelText, values, set, onChange, labelFor = (v) => v) {
  const wrap = el("div", "filter-row");
  wrap.appendChild(el("span", "filter-label", labelText));
  const chips = el("div", "chips");
  for (const v of values) {
    const b = el("button", "chip", labelFor(v));
    b.type = "button";
    if (set.has(v)) b.classList.add("on");
    b.addEventListener("click", () => {
      if (set.has(v)) set.delete(v);
      else set.add(v);
      b.classList.toggle("on");
      onChange();
    });
    chips.appendChild(b);
  }
  wrap.appendChild(chips);
  return wrap;
}

export function buildFilterBar({ filters, abilities, costs, colors = CARD_COLORS, onChange, showOwnership = true }) {
  const bar = el("div", "filter-bar");

  const top = el("div", "filter-row");
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "Search name, ability or card ID";
  search.className = "filter-search";
  search.value = filters.search;
  // Every keystroke rebuilds a several-hundred-card grid, so typing at
  // normal speed without this queues up a rebuild per character and the
  // input visibly lags behind what was typed. Debouncing lets a fast typist
  // finish a word before the (still real, still synchronous) rebuild runs.
  let searchDebounce = null;
  search.addEventListener("input", () => {
    filters.search = search.value.trim();
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(onChange, 150);
  });
  top.appendChild(search);

  if (showOwnership) {
    const sel = document.createElement("select");
    for (const [v, label] of [["all", "All cards"], ["owned", "Only cards I have"], ["missing", "Only cards I'm missing"]]) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = label;
      if (filters.owned === v) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", () => { filters.owned = sel.value; onChange(); });
    top.appendChild(sel);
  }

  const abilitySel = document.createElement("select");
  const anyOpt = document.createElement("option");
  anyOpt.value = "";
  anyOpt.textContent = "Any ability";
  abilitySel.appendChild(anyOpt);
  const abilityNameSets = new Map(abilities.map((a) => [a.name, new Set([a.name, ...(a.aliases ?? [])])]));
  for (const a of abilities) {
    const o = document.createElement("option");
    o.value = a.name;
    o.textContent = a.name;
    if (filters.ability === a.name) o.selected = true;
    abilitySel.appendChild(o);
  }
  abilitySel.addEventListener("change", () => {
    filters.ability = abilitySel.value;
    filters.abilityNames = abilityNameSets.get(abilitySel.value) ?? null;
    onChange();
  });
  top.appendChild(abilitySel);

  const clear = el("button", "secondary", "Clear filters");
  clear.type = "button";
  clear.addEventListener("click", () => {
    filters.search = "";
    filters.ranks.clear();
    filters.types.clear();
    filters.costs.clear();
    filters.colors.clear();
    filters.ability = "";
    filters.abilityNames = null;
    filters.targeting.clear();
    filters.owned = "all";
    onChange(true);
  });
  top.appendChild(clear);
  bar.appendChild(top);

  bar.appendChild(chipRow("Rank", RANKS, filters.ranks, onChange));
  bar.appendChild(chipRow("Type", TYPES, filters.types, onChange, typeLabel));
  bar.appendChild(chipRow("Cost", costs, filters.costs, onChange));
  const colourRow = chipRow("Chains on", colors, filters.colors, onChange);
  // Swatch on each chip so the colours are pickable by eye, not by reading.
  for (const chip of colourRow.querySelectorAll(".chip")) {
    const dot = el("span", "chip-swatch");
    dot.style.background = `var(--cardcolor-${chip.textContent}, ${chip.textContent})`;
    chip.prepend(dot);
  }
  bar.appendChild(colourRow);
  bar.appendChild(chipRow("Targeting", TARGETING_KINDS, filters.targeting, onChange, (v) => TARGETING_LABEL[v]));
  return bar;
}

// ---------------------------------------------------------------- card tile

// `countText` overrides the quantity line - the deck view uses the game's own
// "in deck / owned" form there, which only means something with a deck in hand.
export function cardTile(
  card,
  { count = 0, owned = true, onClick, badge, countText, actionLabel, actionClass, onAction } = {}
) {
  // A plain button can't host the action button below without nesting
  // interactive elements, so the tile itself is a div acting as a button
  // (role + tabIndex + keydown), matching how .bulk-give already does this.
  const tile = el("div", "card-tile");
  tile.setAttribute("role", "button");
  tile.tabIndex = 0;
  if (!owned) tile.classList.add("unowned");

  // Art, with the rank in the top-right corner and the cost shown as pips
  // along the bottom edge - the same arrangement the game's own deck editor
  // uses, so the cards read the way players already expect.
  const art = el("div", "card-art");
  art.appendChild(cardImage(card.id, "face", "card-art-img"));
  art.appendChild(el("span", "card-rank", card.rank ?? ""));
  if (card.cost > 0) {
    const pips = el("div", "cost-pips");
    pips.title = `Cost ${card.cost}`;
    for (let i = 0; i < card.cost; i++) pips.appendChild(el("span", "pip"));
    art.appendChild(pips);
  } else {
    const pips = el("div", "cost-pips");
    pips.appendChild(el("span", "pip-zero", "0"));
    art.appendChild(pips);
  }
  if (badge !== undefined) art.appendChild(el("span", "card-slot-badge", badge));
  tile.appendChild(art);

  tile.appendChild(el("span", "card-tile-name", card.name));
  // The collection grid puts a "Qty:" control right underneath, so it passes
  // "" here rather than repeating the number; the deck view still uses this
  // line for its own "in deck / owned" form.
  if (countText !== "") {
    tile.appendChild(el("span", "card-tile-count", countText ?? (count > 0 ? `\u00d7${count}` : "0")));
  }
  // Same four boxes as the card detail overlay's stat panel, scaled down to
  // fit a grid tile. All four are always drawn - a blank MV box on a card
  // that can't move is what the game itself shows, not an omission - so a
  // stat-less tile (a mag, a shield) still gets the row, just empty.
  const stats = el("div", "tile-stats");
  for (const [key, value] of [["HP", card.hp], ["AP", card.ap], ["TP", card.tp], ["MV", card.mv]]) {
    const cell = el("div", "tile-stat");
    cell.appendChild(el("span", "tile-stat-key", key));
    cell.appendChild(el("span", "tile-stat-val", value ?? ""));
    stats.appendChild(cell);
  }
  tile.appendChild(stats);
  if (actionLabel && onAction) {
    const action = el("button", actionClass ? `card-tile-action ${actionClass}` : "card-tile-action", actionLabel);
    action.type = "button";
    action.addEventListener("click", (e) => { e.stopPropagation(); onAction(card); });
    tile.appendChild(action);
  }
  tile.title = `${card.name} (#${card.id}) — ${card.rank}, cost ${card.cost}`;
  if (onClick) {
    tile.addEventListener("click", () => onClick(card));
    tile.addEventListener("keydown", (e) => {
      if (e.target !== tile) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(card); }
    });
  }
  return tile;
}

// ---------------------------------------------------------------- dialogs

export function openDialog(build, { title, subtitle } = {}) {
  const back = el("div", "modal-backdrop");
  const panel = el("div", "modal");
  const close = el("button", "modal-close", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  const dismiss = () => {
    back.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => { if (e.key === "Escape") dismiss(); };
  close.addEventListener("click", dismiss);
  back.addEventListener("click", (e) => { if (e.target === back) dismiss(); });
  document.addEventListener("keydown", onKey);
  // A real title bar rather than a button floating over the content: absolute
  // positioning put it on top of the scrolling body's scrollbar, and the theme
  // letter-spaces every button, which shifts a lone glyph off centre in a
  // fixed-size box. Laying the row out means it simply cannot land wrong.
  const header = el("div", "modal-header");
  if (title) {
    const heading = el("div", "modal-heading");
    heading.appendChild(el("h3", "modal-title", title));
    if (subtitle) heading.appendChild(el("span", "modal-subtitle", subtitle));
    header.appendChild(heading);
  }
  header.appendChild(close);
  const body = el("div", "modal-body");
  panel.appendChild(header);
  panel.appendChild(body);
  build(body, dismiss, panel);
  back.appendChild(panel);
  document.body.appendChild(back);
  return dismiss;
}

export function openImageViewer(cardId, name) {
  openDialog((body, _dismiss, panel) => {
    panel.classList.add("modal-image");
    // "full" is the stitched 512-wide card; "face" is the ~180px thumbnail the
    // grid uses, which is not what "view full size" should show.
    const img = cardImage(cardId, "full", "card-full");
    body.appendChild(img);
    // Say what is actually on screen. Not every card has larger artwork - the
    // story characters and a few others only ever get the card-list image -
    // and calling that "full size" would be a lie.
    const note = el("p", "hint", "Click outside or press Escape to close.");
    img.addEventListener("load", () => {
      const fallback = (img.getAttribute("src") ?? "").includes("/face/");
      note.textContent = fallback
        ? `${img.naturalWidth}\u00d7${img.naturalHeight} — this card has no larger artwork, so its card-list image is shown.`
        : `${img.naturalWidth}\u00d7${img.naturalHeight}, at original resolution. Click outside or press Escape to close.`;
    });
    body.appendChild(note);
  }, { title: name });
}

export function openAbilityGlossary(abilitiesByName, focusName, { allCards, onOpenCard } = {}) {
  openDialog((body, _dismiss, panel) => {
    panel.classList.add("modal-glossary");
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Filter abilities";
    search.className = "filter-search";
    body.appendChild(search);
    const list = el("div", "glossary-list");
    body.appendChild(list);

    // abilitiesByName maps aliases too, so de-duplicate before listing.
    const entries = [...new Set(abilitiesByName.values())].sort((a, b) => a.name.localeCompare(b.name));
    // Counted once per entry up front rather than inside render(): neither
    // allCards nor an ability's own aliases change while this dialog is
    // open, so re-scanning all ~700 cards for every visible entry on every
    // keystroke was pure waste - it only ever produces the same number.
    const countByName = new Map();
    if (allCards) {
      for (const a of entries) {
        const names = new Set([a.name, ...(a.aliases ?? [])]);
        countByName.set(a.name, allCards.filter((c) => isCollectable(c) && (c.abilities ?? []).some((t) => names.has(t.name))).length);
      }
    }
    const countFor = (a) => countByName.get(a.name) ?? 0;
    const render = () => {
      const q = search.value.trim().toLowerCase();
      list.replaceChildren();
      for (const a of entries) {
        if (q && !`${a.name} ${a.description}`.toLowerCase().includes(q)) continue;
        const item = el("div", "glossary-item");
        if (focusName && a.name === focusName) item.classList.add("focused");
        const head = el("div", "glossary-name");
        if (allCards) {
          const pick = el("button", "linklike", a.name);
          pick.type = "button";
          pick.title = "Show the cards that have this ability";
          pick.addEventListener("click", () => openAbilityCards(a, allCards, onOpenCard));
          head.appendChild(pick);
          const n = countFor(a);
          if (n) head.appendChild(el("span", "glossary-count", `${n} ${n === 1 ? "card" : "cards"}`));
        } else {
          head.appendChild(document.createTextNode(a.name));
        }
        if (a.kind === "restriction") head.appendChild(el("span", "tag-restriction", "restriction"));
        if (a.variesByCard) head.appendChild(el("span", "tag-varies", "varies by card"));
        item.appendChild(head);
        // A varying ability has no one true wording, so nothing here should
        // read like it does: showing whichever card's number happened to be
        // picked first, unlabelled, is indistinguishable from a fact about
        // the ability itself. Only the cards below carry any card's real
        // number, each attributed to the card it actually belongs to.
        const desc = a.variesByCard
          ? "The exact number or condition is different on every card that has this ability \u2014 open it to see each one's own wording."
          : a.description || "";
        if (desc) item.appendChild(el("p", "glossary-desc", desc));
        list.appendChild(item);
      }
      if (!list.childElementCount) list.appendChild(el("p", "hint", "No abilities match."));
    };
    search.addEventListener("input", render);
    render();
    if (focusName) {
      requestAnimationFrame(() => list.querySelector(".focused")?.scrollIntoView({ block: "center" }));
    }
  }, { title: "Ability glossary" });
}

// The game prints a 5-wide, 6-tall range grid on the card face: "#" is the
// square the card itself occupies, "*" every square it reaches. Reproduced
// here rather than described in words, because the shape is the point.
function rangeGrid(range) {
  // The stored grid is five wide, but no card in the table reaches either
  // outer column, so they are dropped and every card draws the same three
  // wide. Trimming to each card's own used columns instead would make the
  // grid change width from card to card and lose the sense of where the
  // squares sit relative to the piece. The check is still per card, so a grid
  // that did use an edge would render in full rather than lose it.
  const width = Math.max(...range.map((row) => row.length));
  const columnEmpty = (x) => range.every((row) => (row[x] ?? "-") === "-");
  const trimEdges = width > 2 && columnEmpty(0) && columnEmpty(width - 1);
  const first = trimEdges ? 1 : 0;
  const last = trimEdges ? width - 2 : width - 1;

  const wrap = el("div", "range-grid");
  // The column count is the only thing that varies per card; cell size and
  // gap are CSS's job (they differ between the overlay and any other use),
  // driven by the same --range-cell variable the cells size themselves from
  // so the two can never drift out of sync again.
  wrap.style.setProperty("--range-cols", last - first + 1);
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", "Attack range grid");
  for (const row of range) {
    for (let x = first; x <= last; x++) {
      const ch = row[x] ?? "-";
      const cell = el("span", "range-cell");
      // "@" is one card's way of saying its own square is also reached.
      if (ch === "#" || ch === "@") cell.classList.add("origin");
      if (ch === "*" || ch === "@") cell.classList.add("hit");
      wrap.appendChild(cell);
    }
  }
  return wrap;
}

// One connection-colour tab. Clicking it asks what else chains on that
// colour, which is the question the colours exist to answer.
function colourChip(colour, side, onPick) {
  const chip = el(onPick ? "button" : "span", "edge-chip");
  chip.style.background = `var(--cardcolor-${colour}, ${colour})`;
  const where = side === "left" ? "Left" : side === "right" ? "Right" : "Top";
  if (onPick) {
    chip.type = "button";
    chip.title = `${where} connection colour: ${colour} — click to see what chains on it`;
    chip.addEventListener("click", (e) => { e.stopPropagation(); onPick(colour); });
  } else {
    chip.title = `${where} connection colour: ${colour}`;
  }
  return chip;
}

// A recreation of the card as the game prints it: name bar with the rank
// badge, the cost as pips beneath it, the art framed by its connection
// colours, and the HP/AP/TP/MV panel across the bottom.
//
// The four stat boxes are always drawn, even when a stat is blank - the game
// shows an empty MV box on a card that cannot move rather than omitting it,
// and the fixed 2x2 block is part of how the card reads.
function gameCard(card, onOpenFull, onColourPick) {
  const frame = el("div", "game-card");

  const head = el("div", "game-card-head");
  head.appendChild(el("span", "game-card-rank", card.rank ?? ""));
  head.appendChild(el("span", "game-card-name", card.name));
  frame.appendChild(head);

  // The row is a fixed length with the lit pips banked to the right-hand end,
  // the way the game draws it.
  const cost = el("div", "game-card-cost");
  cost.title = `Cost ${card.cost}`;
  for (let i = 0; i < COST_PIP_SLOTS; i++) {
    cost.appendChild(el("span", i >= COST_PIP_SLOTS - card.cost ? "gc-pip lit" : "gc-pip"));
  }
  frame.appendChild(cost);

  // The coloured tabs down each edge are the connection colours: cards link
  // where an edge colour matches, so they belong on the card itself.
  const body = el("div", "game-card-body");
  const edge = (side) => {
    const strip = el("div", `game-card-edge ${side}`);
    for (const colour of card.colors?.[side] ?? []) {
      strip.appendChild(colourChip(colour, side, onColourPick));
    }
    return strip;
  };
  body.appendChild(edge("left"));
  const art = el("div", "game-card-art");
  if (card.colors?.top?.length) {
    const strip = el("div", "game-card-top");
    for (const colour of card.colors.top) {
      strip.appendChild(colourChip(colour, "top", onColourPick));
    }
    art.appendChild(strip);
  }
  const img = cardImage(card.id, "face", "game-card-img");
  img.title = "Click to view full size";
  if (onOpenFull) img.addEventListener("click", onOpenFull);
  art.appendChild(img);
  if (card.range) {
    const overlay = el("div", "range-overlay");
    overlay.appendChild(rangeGrid(card.range));
    art.appendChild(overlay);
  }
  body.appendChild(art);
  body.appendChild(edge("right"));
  frame.appendChild(body);

  const stats = el("div", "game-card-stats");
  for (const [key, value] of [["HP", card.hp], ["AP", card.ap], ["TP", card.tp], ["MV", card.mv]]) {
    const cell = el("div", "gc-stat");
    cell.appendChild(el("span", "gc-stat-key", key));
    cell.appendChild(el("span", "gc-stat-val", value ?? ""));
    stats.appendChild(cell);
  }
  frame.appendChild(stats);
  return frame;
}

// What chains on a colour. Cards link where an edge colour matches, so this
// lists every card carrying the picked colour, split by the edge it sits on -
// a card with the colour on its left joins onto one carrying it on the right.
export function openColourChain(colour, allCards, onOpenCard) {
  openDialog((body) => {
    const swatch = el("span", "chip-swatch big");
    swatch.style.background = `var(--cardcolor-${colour}, ${colour})`;
    const lead = el("p", "hint");
    lead.appendChild(swatch);
    lead.appendChild(document.createTextNode(
      `Cards that carry the ${colour} connection colour. Two cards chain where the colour on one card's edge ` +
      "matches the other's."
    ));
    body.appendChild(lead);

    const sides = [
      ["left", "On the left edge"],
      ["right", "On the right edge"],
      ["top", "On the top edge"],
    ];
    let any = false;
    for (const [side, heading] of sides) {
      const matches = allCards.filter((c) => isCollectable(c) && (c.colors?.[side] ?? []).includes(colour));
      if (!matches.length) continue;
      any = true;
      body.appendChild(el("h4", null, `${heading} (${matches.length})`));
      const grid = el("div", "card-grid");
      for (const c of matches) {
        grid.appendChild(cardTile(c, {
          countText: "",
          onClick: onOpenCard ? () => onOpenCard(c) : undefined,
        }));
      }
      body.appendChild(grid);
    }
    if (!any) body.appendChild(el("p", "hint", "No cards carry this colour."));
  }, { title: `Chains on ${colour}` });
}

// Which cards carry an ability. The glossary answers "what does this do";
// this answers "where do I find it", which is the question that actually
// comes up when building a deck.
export function openAbilityCards(ability, allCards, onOpenCard) {
  const names = new Set([ability.name, ...(ability.aliases ?? [])]);
  const matches = allCards.filter(
    (c) => isCollectable(c) && (c.abilities ?? []).some((a) => names.has(a.name))
  );
  // Each card's own wording, if the game gives this ability different text
  // (or a different number) from one card to the next.
  const ownText = (c) => c.abilities?.find((a) => names.has(a.name))?.description;

  openDialog((body) => {
    const desc = ability.variesByCard
      ? "The exact number or condition is different on every card that has this ability. Each one below shows " +
        "its own wording rather than a single description that could only be right for some of them."
      : ability.description || "";
    if (desc) body.appendChild(el("p", "ability-desc", desc));
    if (!matches.length) {
      body.appendChild(el("p", "hint", "No collectable card carries this ability."));
      return;
    }
    body.appendChild(el("h4", null, `${matches.length} ${matches.length === 1 ? "card" : "cards"}`));
    const grid = el("div", "card-grid");
    for (const c of matches) {
      const cell = el("div", "ability-card-cell");
      cell.appendChild(cardTile(c, { countText: "", onClick: onOpenCard ? () => onOpenCard(c) : undefined }));
      const text = ownText(c);
      if (ability.variesByCard && text) cell.appendChild(el("p", "ability-card-own-text", text));
      grid.appendChild(cell);
    }
    body.appendChild(grid);
  }, { title: ability.name });
}

// The card detail dialog. `context` supplies what the save knows about this
// card - how many the player holds, and how its rank differs offline.
export function openCardDetail(card, abilitiesByName, context = {}) {
  openDialog((body, _dismiss, panel) => {
    panel.classList.add("modal-card");

    const top = el("div", "card-detail-top");
    const figure = el("div", "card-detail-figure");
    const openFull = () => openImageViewer(card.id, card.name);
    const openChain = context.allCards
      ? (colour) => openColourChain(colour, context.allCards, context.onOpenCard)
      : undefined;
    figure.appendChild(gameCard(card, openFull, openChain));
    const viewBtn = el("button", "linklike", "View full size");
    viewBtn.type = "button";
    viewBtn.addEventListener("click", openFull);
    figure.appendChild(viewBtn);
    if (card.capabilities) figure.appendChild(el("p", "card-caps", card.capabilities));
    top.appendChild(figure);

    const right = el("div", "card-detail-right");
    const facts = el("dl", "card-facts");
    const fact = (k, v) => {
      if (v === null || v === undefined || v === "") return;
      facts.appendChild(el("dt", null, k));
      facts.appendChild(el("dd", null, String(v)));
    };
    // Cost is already the pip row on the card and target mode is spelled out
    // by the range grid, so neither is repeated here.
    fact("Usable when", usabilityText(card));
    if (context.count !== undefined) fact("You hold", context.count > 0 ? `${context.count} copies` : "none");
    right.appendChild(facts);

    // Rank is the one thing that genuinely differs between online and offline
    // play, and only when the save's own override bit is set for this card.
    const online = card.rank;
    const offline = context.offlineRank ?? card.rank;
    // Almost every card plays at the same rank either way, so the section only
    // appears when this save actually marks the card for offline downranking.
    if (offline !== online) {
      const rankBox = el("div", "rank-box");
      rankBox.appendChild(el("h4", null, "Rank"));
      const rankRow = el("div", "rank-row");
      rankRow.appendChild(el("span", "rank-pill", `Online: ${online}`));
      rankRow.appendChild(el("span", "rank-pill changed", `Offline: ${offline}`));
      rankBox.appendChild(rankRow);
      rankBox.appendChild(el(
        "p",
        "hint",
        "This save marks this card for offline downranking, so offline play treats it as a lower rank."
      ));
      right.appendChild(rankBox);
    }

    const targetingSentence = cardTargetingSentence(card);
    if (targetingSentence || card.flavour) {
      right.appendChild(el("h4", null, "Description"));
      if (targetingSentence) right.appendChild(el("p", "card-targeting", targetingSentence));
      if (card.flavour) right.appendChild(el("p", "card-flavour", card.flavour));
    }

    const abilities = card.abilities ?? [];
    const abilityHead = el("div", "section-head");
    abilityHead.appendChild(el("h4", null, "Abilities"));
    const gloss = el("button", "secondary btn-small", "Open full ability glossary");
    gloss.type = "button";
    gloss.addEventListener("click", () => openAbilityGlossary(abilitiesByName, undefined, {
      allCards: context.allCards,
      onOpenCard: context.onOpenCard,
    }));
    abilityHead.appendChild(gloss);
    right.appendChild(abilityHead);
    if (!abilities.length) {
      right.appendChild(el("p", "hint", "This card has no named abilities."));
    } else {
      const list = el("div", "ability-list");
      for (const a of abilities) {
        const entry = abilitiesByName.get(a.name);
        const item = el("div", "ability-item");
        const nameBtn = el("button", "linklike ability-name", a.name);
        nameBtn.type = "button";
        nameBtn.title = "Open in the glossary";
        nameBtn.addEventListener("click", () => openAbilityGlossary(abilitiesByName, a.name, {
          allCards: context.allCards,
          onOpenCard: context.onOpenCard,
        }));
        item.appendChild(nameBtn);
        if (a.kind === "restriction") item.appendChild(el("span", "tag-restriction", "restriction"));
        // Some abilities carry a different number on every card that has them
        // - "Fixed Damage" inflicts 6 on one card and 1 on another - so this
        // card's own wording is shown in preference to the glossary's single
        // representative text, which is only a stand-in for abilities this
        // card gives no text of its own (e.g. a restriction like "SC only").
        // entry?.description is one arbitrary card's wording for a varying
        // ability, so it is only a safe fallback when the ability doesn't
        // vary - otherwise it would present that other card's number as if
        // it belonged to this one.
        // A restriction that says everything in its name ("Tech OK", "SC
        // only") gets no line here rather than a paragraph stating that fact.
        const desc = a.description || (!entry?.variesByCard && entry?.description) || "";
        if (desc) item.appendChild(el("p", "ability-desc", desc));
        list.appendChild(item);
      }
      right.appendChild(list);
    }

    top.appendChild(right);
    body.appendChild(top);
  }, { title: card.name, subtitle: `Card #${card.id} · ${typeLabel(card.type)}` });
}
