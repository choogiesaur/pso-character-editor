// Static reference page: every distinct range-grid shape in the card table,
// what it actually hits, and example cards. Read-only - no save file
// involved, just web/data/ep3-cards.json.

import { el, cardImage, isCollectable, cardTile, openDialog } from "./ep3Cards.js";

const HITS_LABEL = { single: "Single target", multiple: "Multiple targets", everyone: "Everyone" };
const HITS_ORDER = ["single", "multiple", "everyone"];

document.getElementById("back-button").addEventListener("click", () => {
  window.location.href = "./ep3.html";
});

function rangeGridFull(range) {
  // Unlike the compact 3-wide grid the card overlay uses, this reference
  // shows the grid at its real 5-wide shape - the point here is to compare
  // shapes against each other, and trimming the (always-empty) outer columns
  // would hide that they're consistently unused rather than show it.
  const wrap = el("div", "range-grid ranges-page-grid");
  wrap.style.setProperty("--range-cols", 5);
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", "Attack range grid");
  for (const row of range) {
    for (const ch of row) {
      const cell = el("span", "range-cell");
      if (ch === "#" || ch === "@") cell.classList.add("origin");
      if (ch === "*" || ch === "@") cell.classList.add("hit");
      wrap.appendChild(cell);
    }
  }
  return wrap;
}

// Everything from here down counts and shows only cards a player can
// actually obtain. A boss/unused card being "the one example of multiple
// targets in this shape" is misleading the same way it would be as an
// example tile, so the breakdown, the click-through dialog, and the example
// tiles all draw from the same usable subset - the number clicked always
// matches the number of tiles that open.
function hitsBreakdown(cards) {
  const counts = new Map();
  for (const c of cards.filter(isCollectable)) counts.set(c.hits ?? "none", (counts.get(c.hits ?? "none") ?? 0) + 1);
  return counts;
}

function hitsSummary(cards) {
  const counts = hitsBreakdown(cards);
  const parts = [];
  for (const key of HITS_ORDER) {
    const n = counts.get(key);
    if (n) parts.push({ key, label: HITS_LABEL[key], count: n });
  }
  const none = counts.get("none");
  if (none) parts.push({ key: "none", label: "No attack (equipment/buff)", count: none });
  const usableTotal = cards.filter(isCollectable).length;
  return { parts, total: cards.length, usableTotal };
}

function openHitsCards(label, cards) {
  openDialog((body) => {
    const grid = el("div", "card-grid");
    for (const c of [...cards].sort((a, b) => a.id - b.id)) {
      grid.appendChild(cardTile(c, { countText: "" }));
    }
    body.appendChild(grid);
  }, { title: label, subtitle: `${cards.length} ${cards.length === 1 ? "card" : "cards"}` });
}

function hitsLine(groupCards, parts) {
  const p = el("p", "hint range-group-hits");
  parts.forEach((part, i) => {
    if (i > 0) p.appendChild(document.createTextNode(" · "));
    const matching = groupCards.filter((c) => isCollectable(c) && (c.hits ?? "none") === part.key);
    const btn = el("button", "linklike", `${part.label}: ${part.count}`);
    btn.type = "button";
    btn.addEventListener("click", () => openHitsCards(part.label, matching));
    p.appendChild(btn);
  });
  return p;
}

function exampleCards(cards, n = 6) {
  // Cross-referenced against the actual list of usable cards: a boss/unused
  // entry isn't something anyone can put in a deck, so it doesn't belong as
  // an example of what a shape "looks like" to a player - even where that
  // means a hits-bucket with no collectable member goes unrepresented rather
  // than showing a card nobody can hold.
  const usable = cards.filter(isCollectable);
  const pools = new Map();
  for (const c of usable) {
    const key = c.hits ?? "none";
    if (!pools.has(key)) pools.set(key, []);
    pools.get(key).push(c);
  }
  for (const pool of pools.values()) pool.sort((a, b) => a.id - b.id);
  const keys = [...pools.keys()];
  const picked = [];
  let i = 0;
  while (picked.length < n && keys.some((k) => pools.get(k).length)) {
    const key = keys[i % keys.length];
    const pool = pools.get(key);
    if (pool.length) picked.push(pool.shift());
    i++;
  }
  return picked;
}

function cardExampleTile(card) {
  const tile = el("div", "range-example");
  const img = cardImage(card.id, "face", "range-example-img");
  tile.appendChild(img);
  tile.appendChild(el("span", "range-example-name", card.name));
  if (card.hits) tile.appendChild(el("span", "range-example-hits", HITS_LABEL[card.hits]));
  return tile;
}

function renderGroup(range, cards) {
  const group = el("div", "range-group");
  const head = el("div", "range-group-head");
  head.appendChild(rangeGridFull(range));

  const info = el("div", "range-group-info");
  const { parts, total, usableTotal } = hitsSummary(cards);
  const headline = `${usableTotal} usable ${usableTotal === 1 ? "card uses" : "cards use"} this shape`;
  info.appendChild(el(
    "p",
    "range-group-count",
    total > usableTotal ? `${headline} (${total - usableTotal} more exist but can't be collected)` : headline
  ));
  info.appendChild(hitsLine(cards, parts));
  head.appendChild(info);
  group.appendChild(head);

  const examples = el("div", "range-examples");
  for (const c of exampleCards(cards)) examples.appendChild(cardExampleTile(c));
  group.appendChild(examples);
  return group;
}

function renderNoRangeGroup(cards) {
  const group = el("div", "range-group range-group-none");
  const head = el("div", "range-group-head");
  const placeholder = el("div", "range-grid-none", "No range grid");
  head.appendChild(placeholder);

  const info = el("div", "range-group-info");
  const { parts, total, usableTotal } = hitsSummary(cards);
  const headline = `${usableTotal} usable ${usableTotal === 1 ? "card attacks" : "cards attack"} ` +
    `(or affect${usableTotal === 1 ? "s" : ""} the field) without a range grid at all`;
  info.appendChild(el(
    "p",
    "range-group-count",
    total > usableTotal ? `${headline} (${total - usableTotal} more exist but can't be collected)` : headline
  ));
  info.appendChild(hitsLine(cards, parts));
  info.appendChild(el(
    "p",
    "hint",
    "These hit by rule rather than by position - “everyone” effects like Earthquake or Tornado, and " +
      "cards that only ever affect the field itself."
  ));
  head.appendChild(info);
  group.appendChild(head);

  const examples = el("div", "range-examples");
  for (const c of exampleCards(cards)) examples.appendChild(cardExampleTile(c));
  group.appendChild(examples);
  return group;
}

async function main() {
  const cards = await (await fetch("./data/ep3-cards.json")).json();
  const container = document.getElementById("range-groups");
  container.replaceChildren();

  const byShape = new Map();
  const noRange = [];
  for (const c of cards) {
    if (!c.range) {
      noRange.push(c);
      continue;
    }
    const key = c.range.join("|");
    if (!byShape.has(key)) byShape.set(key, { range: c.range, cards: [] });
    byShape.get(key).cards.push(c);
  }

  // A shape only a boss/unused card ever uses isn't something a player can
  // meet in a deck they're building, so it drops off the reference entirely
  // rather than showing a group with nothing collectable in it.
  const allGroups = [...byShape.values()].sort((a, b) => b.cards.length - a.cards.length);
  const groups = allGroups.filter(({ cards: groupCards }) => groupCards.some(isCollectable));
  const droppedShapes = allGroups.length - groups.length;
  const droppedCards = allGroups.length - groups.length
    ? allGroups.filter(({ cards: groupCards }) => !groupCards.some(isCollectable))
        .reduce((n, g) => n + g.cards.length, 0)
    : 0;

  const summaryText = droppedShapes
    ? `${groups.length} distinct range shapes across ${cards.length - droppedCards} usable cards, plus ${noRange.length} ` +
      `with no range grid at all (${droppedShapes} boss-only ${droppedShapes === 1 ? "shape" : "shapes"}, ` +
      `${droppedCards} ${droppedCards === 1 ? "card" : "cards"}, omitted).`
    : `${groups.length} distinct range shapes across ${cards.length} cards, plus ${noRange.length} with no range ` +
      "grid at all.";
  container.appendChild(el("p", "hint", summaryText));
  for (const { range, cards: groupCards } of groups) {
    container.appendChild(renderGroup(range, groupCards));
  }
  if (noRange.length) container.appendChild(renderNoRangeGroup(noRange));
}

main().catch((err) => {
  document.getElementById("range-groups").replaceChildren(
    el("p", "error", `Couldn't load card data: ${err.message}`)
  );
});
