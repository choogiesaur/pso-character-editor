import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GciFile, GciSystemFile, decryptGciCharacterData } from "../../src/gci.js";
import { Ep3CharacterFileView } from "../../src/ep3Character.js";
import {
  verifyDeck,
  DeckError,
  requiredCountsForDecks,
  shortfallForDecks,
} from "../../src/ep3DeckRules.js";

const FIXTURES = "test/gc/ep3";
const CARDS = JSON.parse(readFileSync("web/data/ep3-cards.json", "utf8"));
const BY_ID = new Map(CARDS.map((c) => [c.id, c]));
const definitionFor = (id) => BY_ID.get(id);

function loadCharacter() {
  const sys = new GciSystemFile(new GciFile(new Uint8Array(readFileSync(`${FIXTURES}/ep3-system-fixture.gci`))).dataSection);
  const gci = new GciFile(new Uint8Array(readFileSync(`${FIXTURES}/ep3-character-fixture.gci`)));
  const decrypted = decryptGciCharacterData(gci.dataSection, sys.round1Seed);
  const file = new Ep3CharacterFileView(decrypted);
  return file.characters.find((ch) => !ch.isEmpty);
}

const populatedDecks = (c) => c.decks.map((d) => [...d.cardIds]).filter((ids) => ids.length);

test("every deck in the real save passes the game's own validation", () => {
  const c = loadCharacter();
  const counts = c.cardCounts;
  for (const ids of populatedDecks(c)) {
    assert.deepEqual(verifyDeck(ids, definitionFor, counts), { code: 0, cardId: null });
  }
});

test("emptying the collection invalidates every deck for lack of copies", () => {
  const c = loadCharacter();
  const empty = new Uint8Array(1000);
  for (const ids of populatedDecks(c)) {
    assert.equal(verifyDeck(ids, definitionFor, empty).code, DeckError.NOT_ENOUGH_OWNED);
  }
});

test("topping the collection up to the decks' requirements makes them valid again", () => {
  const c = loadCharacter();
  const decks = populatedDecks(c);
  const counts = new Uint8Array(1000);
  for (const [id, need] of requiredCountsForDecks(decks)) counts[id] = need;
  for (const ids of decks) {
    assert.deepEqual(verifyDeck(ids, definitionFor, counts), { code: 0, cardId: null });
  }
});

test("the requirement is the most any one deck uses, not the total across decks", () => {
  const decks = [
    [1, 100, 100, 200],
    [1, 100, 200, 200, 200],
  ];
  const required = requiredCountsForDecks(decks);
  assert.equal(required.get(100), 2);
  assert.equal(required.get(200), 3);
  // The SC card in slot 0 is never ownership-checked by the game.
  assert.equal(required.has(1), false);
});

test("shortfall reports only the cards actually short, with what's needed", () => {
  const counts = new Uint8Array(1000);
  counts[100] = 1;
  counts[200] = 5;
  const short = shortfallForDecks([[1, 100, 100, 200]], counts);
  assert.deepEqual(short, [{ cardId: 100, held: 1, need: 2 }]);
});

test("a story character card is rejected in the deck body but allowed as the SC", () => {
  const sc = CARDS.find((x) => x.type === "HUNTERS_SC");
  const otherSc = CARDS.find((x) => x.type === "HUNTERS_SC" && x.id !== sc.id);
  const item = CARDS.find((x) => x.type === "ITEM");
  const counts = new Uint8Array(1000).fill(9);

  assert.equal(verifyDeck([sc.id, item.id], definitionFor, counts).code, 0);
  const bad = verifyDeck([sc.id, otherSc.id], definitionFor, counts);
  assert.equal(bad.code, DeckError.SC_IN_DECK_BODY);
  assert.equal(bad.cardId, otherSc.id);
});

test("Castor, Pollux and Leukon Knight are rejected as ordinary deck cards", () => {
  const sc = CARDS.find((x) => x.type === "HUNTERS_SC");
  const counts = new Uint8Array(1000).fill(9);
  for (const id of [667, 668, 669, 702, 703]) {
    assert.ok(BY_ID.has(id), `card ${id} should exist`);
    const r = verifyDeck([sc.id, id], definitionFor, counts);
    assert.equal(r.code, DeckError.SC_IN_DECK_BODY, `card ${id} (${BY_ID.get(id).name}) should be rejected`);
  }
});

test("card 666 is an ordinary deck card, not a guarded ID", () => {
  const sc = CARDS.find((x) => x.type === "HUNTERS_SC");
  const counts = new Uint8Array(1000).fill(9);
  assert.equal(BY_ID.get(666).type, "ACTION");
  assert.equal(verifyDeck([sc.id, 666], definitionFor, counts).code, 0);
});

test("the remaining deck rules each trigger on their own condition", () => {
  const hunters = CARDS.find((x) => x.type === "HUNTERS_SC");
  const arkz = CARDS.find((x) => x.type === "ARKZ_SC");
  const item = CARDS.find((x) => x.type === "ITEM");
  const creature = CARDS.find((x) => x.type === "CREATURE");
  const counts = new Uint8Array(1000).fill(9);

  assert.equal(verifyDeck([999999], definitionFor, counts).code, DeckError.NO_DEFINITION);
  assert.equal(verifyDeck([item.id, item.id], definitionFor, counts).code, DeckError.SC_SLOT_NOT_SC);
  assert.equal(
    verifyDeck([hunters.id, item.id, item.id, item.id, item.id], definitionFor, counts).code,
    DeckError.TOO_MANY_COPIES
  );
  assert.equal(verifyDeck([arkz.id, item.id], definitionFor, counts).code, DeckError.ITEM_UNDER_ARKZ_SC);
  assert.equal(verifyDeck([hunters.id, creature.id], definitionFor, counts).code, DeckError.CREATURE_UNDER_HUNTERS_SC);
});

test("ownership is skipped when no collection is supplied", () => {
  const c = loadCharacter();
  for (const ids of populatedDecks(c)) {
    assert.equal(verifyDeck(ids, definitionFor).code, 0);
  }
});
