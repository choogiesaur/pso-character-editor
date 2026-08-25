// Static reference page: every distinct range-grid shape in the card table,
// what it actually hits, and example cards. Read-only - no save file
// involved, just web/data/ep3-cards.json.

import { el, cardImage, isCollectable } from "./ep3Cards.js";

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

function hitsBreakdown(cards) {
  const counts = new Map();
  for (const c of cards) counts.set(c.hits ?? "none", (counts.get(c.hits ?? "none") ?? 0) + 1);
  return counts;
}

function hitsSummary(cards) {
  const counts = hitsBreakdown(cards);
  const total = cards.length;
  const parts = [];
  for (const key of HITS_ORDER) {
    const n = counts.get(key);
    if (n) parts.push(`${HITS_LABEL[key]}: ${n}`);
  }
  const none = counts.get("none");
  if (none) parts.push(`No attack (equipment/buff): ${none}`);
  const dominant = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return { parts, total, mixed: counts.size > 1, dominant: dominant ? dominant[0] : "none" };
}

function exampleCards(cards, n = 6) {
  // Named, collectable cards read better as examples than boss/unused ones,
  // and a spread across hit types (when the group has more than one) shows
  // the split rather than n copies of the same label.
  const pools = new Map();
  for (const c of cards) {
    const key = c.hits ?? "none";
    if (!pools.has(key)) pools.set(key, []);
    pools.get(key).push(c);
  }
  for (const pool of pools.values()) {
    pool.sort((a, b) => (isCollectable(b) - isCollectable(a)) || a.id - b.id);
  }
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
  const { parts, total, mixed } = hitsSummary(cards);
  info.appendChild(el("p", "range-group-count", `${total} ${total === 1 ? "card uses" : "cards use"} this shape`));
  const summary = el("p", "hint", parts.join(" · "));
  info.appendChild(summary);
  if (mixed) {
    info.appendChild(el(
      "p",
      "hint range-group-warning",
      "Cards sharing this exact shape don't all hit the same way - see below."
    ));
  }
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
  const { parts, total } = hitsSummary(cards);
  info.appendChild(el(
    "p",
    "range-group-count",
    `${total} ${total === 1 ? "card attacks" : "cards attack"} (or affect${total === 1 ? "s" : ""} the field) ` +
      "without a range grid at all"
  ));
  info.appendChild(el("p", "hint", parts.join(" · ")));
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

  const groups = [...byShape.values()].sort((a, b) => b.cards.length - a.cards.length);
  container.appendChild(el(
    "p",
    "hint",
    `${groups.length} distinct range shapes across ${cards.length} cards, plus ${noRange.length} with no range ` +
      "grid at all."
  ));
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
