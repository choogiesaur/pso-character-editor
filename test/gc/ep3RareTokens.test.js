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

// ---------------------------------------------------------------- encoding

import { readFileSync as read2 } from "node:fs";
import { GciFile, GciSystemFile, decryptGciCharacterData, encryptGciCharacterData } from "../../src/gci.js";
import { Ep3CharacterFileView, NUM_RARE_TOKENS } from "../../src/ep3Character.js";
import { encodeRareToken, decodeRareToken, buildRareTokens, RARE_TOKEN_PRIMES } from "../../src/ep3RareTokens.js";

// Deterministic stand-in for Math.random so token contents are reproducible.
const seeded = (seed) => () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

function loadEp3() {
  const sys = new GciSystemFile(new GciFile(new Uint8Array(read2("test/gc/ep3/ep3-system-fixture.gci"))).dataSection);
  const gci = new GciFile(new Uint8Array(read2("test/gc/ep3/ep3-character-fixture.gci")));
  const decrypted = decryptGciCharacterData(gci.dataSection, sys.round1Seed);
  return { seed: sys.round1Seed, gci, decrypted };
}

test("the prime field only ever holds primes in the game's documented range", () => {
  assert.ok(RARE_TOKEN_PRIMES.length > 0);
  for (const p of RARE_TOKEN_PRIMES) {
    assert.ok(p >= 1009 && p <= 2039);
    for (let d = 2; d * d <= p; d++) assert.notEqual(p % d, 0, `${p} is not prime`);
  }
});

test("every card ID encodes to a token that decodes back to it", () => {
  const random = seeded(7);
  for (const c of CARDS) {
    const decoded = decodeRareToken(encodeRareToken(c.id, random));
    assert.equal(decoded.cardId, c.id, `card ${c.id} did not survive the round trip`);
    assert.ok(decoded.prime >= 1009 && decoded.prime <= 2039);
  }
});

test("tokens stay inside 64 bits and the 44-bit value field", () => {
  const random = seeded(11);
  for (const c of CARDS) {
    const t = encodeRareToken(c.id, random);
    assert.ok(t < (1n << 64n), "token overflows 64 bits");
    assert.ok((t & ((1n << 44n) - 1n)) < (1n << 44n));
  }
});

test("the token list is rebuilt to match the counts, one token per copy", () => {
  const counts = new Uint8Array(1000);
  const [a, b] = rareIds;
  counts[a] = 3;
  counts[b] = 1;
  const ordinary = CARDS.find((c) => !isTokenBackedRank(c.rank));
  counts[ordinary.id] = 40;

  const tokens = buildRareTokens(counts, rankFor, seeded(3));
  assert.equal(tokens.length, 4, "ordinary cards must not consume token slots");
  const tally = new Map();
  for (const t of tokens) {
    const d = decodeRareToken(t);
    tally.set(d.cardId, (tally.get(d.cardId) ?? 0) + 1);
  }
  assert.deepEqual([...tally].sort((x, y) => x[0] - y[0]), [[a, 3], [b, 1]].sort((x, y) => x[0] - y[0]));
});

test("rebuilding never exceeds the array, even from an over-full collection", () => {
  const counts = new Uint8Array(1000);
  for (const id of rareIds) counts[id] = 10;
  assert.equal(buildRareTokens(counts, rankFor, seeded(5)).length, NUM_RARE_TOKENS);
});

test("a rare card edited with matching tokens survives download and re-import", () => {
  const { seed, gci, decrypted } = loadEp3();
  const c = new Ep3CharacterFileView(decrypted).characters.find((ch) => !ch.isEmpty);
  const rare = CARDS.find((x) => isTokenBackedRank(x.rank) && x.id < 1000);

  const counts = new Uint8Array(c.cardCounts);
  counts[rare.id] = 5;
  c.setCardCounts(counts);
  c.setRareTokens(buildRareTokens(counts, rankFor, seeded(13)));

  const out = gci.raw.slice();
  const outGci = new GciFile(out);
  outGci.setDataSection(encryptGciCharacterData(decrypted, seed));
  outGci.recomputeChecksum();

  const back = new GciFile(new Uint8Array(out));
  const rc = new Ep3CharacterFileView(decryptGciCharacterData(back.dataSection, seed))
    .characters.find((ch) => !ch.isEmpty);

  assert.equal(rc.cardCounts[rare.id], 5);
  // ...and the game's own recount agrees, which is what stops it reverting.
  const tally = new Map();
  for (const t of rc.rareTokens) {
    const d = decodeRareToken(t);
    if (d) tally.set(d.cardId, (tally.get(d.cardId) ?? 0) + 1);
  }
  assert.equal(tally.get(rare.id), 5, "the tokens must agree with the count");
  for (const [id, n] of tally) {
    assert.equal(rc.cardCounts[id], n, `card ${id}: count and tokens disagree`);
  }
});
