import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  RARE_TOKEN_SLOTS,
  rareTokensUsed,
  rareTokenBudget,
  headroomForCard,
  trimRareCardsToFit,
  isTokenBackedRank,
} from "../../src/ep3RareTokens.js";

const CARDS = JSON.parse(readFileSync("web/data/ep3-cards.json", "utf8"));
const RANK = new Map(CARDS.map((c) => [c.id, c.rank]));
const rankFor = (id) => RANK.get(id);
const rareIds = CARDS.filter((c) => isTokenBackedRank(c.rank)).map((c) => c.id);

test("the token array is the binding limit, not the per-card count", () => {
  // 201 rare cards against 450 slots: one or two of each fits, three doesn't.
  assert.equal(rareIds.length, 201);
  assert.ok(rareIds.length * 2 <= RARE_TOKEN_SLOTS);
  assert.ok(rareIds.length * 3 > RARE_TOKEN_SLOTS);
});

test("setting every card to 10 overruns the token array", () => {
  const counts = new Uint8Array(1000);
  for (const c of CARDS) counts[c.id] = 10;
  const { used, over } = rareTokenBudget(counts, rankFor);
  assert.equal(used, 2010);
  assert.equal(over, 2010 - RARE_TOKEN_SLOTS);
});

test("one of each card stays comfortably inside the budget", () => {
  const counts = new Uint8Array(1000);
  for (const c of CARDS) counts[c.id] = 1;
  assert.equal(rareTokenBudget(counts, rankFor).over, 0);
});

test("ordinary cards cost no tokens at all", () => {
  const counts = new Uint8Array(1000);
  for (const c of CARDS) if (!isTokenBackedRank(c.rank)) counts[c.id] = 99;
  assert.equal(rareTokensUsed(counts, rankFor), 0);
  assert.equal(headroomForCard(counts, rankFor, CARDS.find((c) => !isTokenBackedRank(c.rank)).id), Infinity);
});

test("headroom accounts for what the rest of the collection already claims", () => {
  // Counts are single bytes in the save, so spread the load over several
  // cards rather than using an impossible per-card value.
  const counts = new Uint8Array(1000);
  const [a, ...rest] = rareIds;
  let placed = 0;
  for (const id of rest) {
    if (placed >= 400) break;
    counts[id] = Math.min(99, 400 - placed);
    placed += counts[id];
  }
  assert.equal(placed, 400);
  assert.equal(headroomForCard(counts, rankFor, a), RARE_TOKEN_SLOTS - 400);
  counts[a] = 20;
  assert.equal(headroomForCard(counts, rankFor, a), RARE_TOKEN_SLOTS - 400);
});

test("trimming brings an overrun collection back inside the budget", () => {
  const counts = new Uint8Array(1000);
  for (const c of CARDS) counts[c.id] = 10;
  const removed = trimRareCardsToFit(counts, rankFor);
  assert.equal(removed, 2010 - RARE_TOKEN_SLOTS);
  assert.equal(rareTokenBudget(counts, rankFor).used, RARE_TOKEN_SLOTS);
  assert.equal(rareTokenBudget(counts, rankFor).over, 0);
});

test("trimming leaves ordinary cards untouched", () => {
  const counts = new Uint8Array(1000);
  for (const c of CARDS) counts[c.id] = 10;
  trimRareCardsToFit(counts, rankFor);
  for (const c of CARDS) {
    if (!isTokenBackedRank(c.rank)) assert.equal(counts[c.id], 10, `card ${c.id} should be untouched`);
  }
});

test("trimming takes from the biggest stacks first and can be given a floor", () => {
  const counts = new Uint8Array(1000);
  const [a, b] = rareIds;
  counts[a] = 99;
  counts[b] = 10;
  for (const id of rareIds.slice(2, 8)) counts[id] = 99;
  const before = counts[a];
  trimRareCardsToFit(counts, rankFor, 3);
  assert.equal(rareTokenBudget(counts, rankFor).over, 0);
  // The small stack survives; the large ones absorb the trimming.
  assert.equal(counts[b], 10);
  assert.ok(counts[a] < before);
});

test("a trim floor is respected even when the budget cannot be met", () => {
  const counts = new Uint8Array(1000);
  for (const id of rareIds) counts[id] = 5;
  trimRareCardsToFit(counts, rankFor, 5);
  for (const id of rareIds) assert.equal(counts[id], 5);
});
