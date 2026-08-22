import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GciFile, GciSystemFile, GciDataType, decryptGciCharacterData, encryptGciCharacterData } from "../../src/gci.js";
import {
  Ep3CharacterFileView,
  applyTrivialCipher,
  writeCardCountChecksums,
  CHARACTER_FILE_SIZE,
  NUM_CARD_IDS,
  NUM_DECKS,
  DECK_SIZE,
  SIGNATURE,
} from "../../src/ep3Character.js";

const FIXTURES = "test/gc/ep3";

function loadFixture() {
  const sys = new GciSystemFile(new GciFile(new Uint8Array(readFileSync(`${FIXTURES}/ep3-system-fixture.gci`))).dataSection);
  const gci = new GciFile(new Uint8Array(readFileSync(`${FIXTURES}/ep3-character-fixture.gci`)));
  return { seed: sys.round1Seed, gci, decrypted: decryptGciCharacterData(gci.dataSection, sys.round1Seed) };
}

test("the Episode III character file is recognized and is the documented size", () => {
  const { gci, decrypted } = loadFixture();
  assert.equal(gci.dataType, GciDataType.EP3_CHARACTER);
  assert.equal(decrypted.length, CHARACTER_FILE_SIZE);
  assert.equal(CHARACTER_FILE_SIZE, 0x194b0);
});

test("occupied character slots carry the shared PSO signature", () => {
  const { decrypted } = loadFixture();
  const file = new Ep3CharacterFileView(decrypted);
  const occupied = file.characters.filter((c) => !c.isEmpty);
  assert.ok(occupied.length > 0, "fixture should have at least one character");
  for (const c of occupied) assert.equal(c.signature, SIGNATURE);
});

// The strongest evidence the card collection is being read correctly: a
// freshly-started character owns exactly one copy of each starter card. Wrong
// key material would give bytes averaging 127 with counts far above the
// game's own limit.
test("the card collection deobfuscates to plausible counts, not noise", () => {
  const { decrypted } = loadFixture();
  const file = new Ep3CharacterFileView(decrypted);
  for (const c of file.characters) {
    if (c.isEmpty) continue;
    const counts = c.cardCounts;
    assert.equal(counts.length, NUM_CARD_IDS);
    let distinct = 0;
    let overLimit = 0;
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] > 0) distinct++;
      if (counts[i] > 99) overLimit++;
    }
    assert.ok(distinct > 0, "character should hold some cards");
    assert.equal(overLimit, 0, "no count should exceed the game's own 99 limit");
  }
});

test("the trivial cipher is its own inverse", () => {
  const data = new Uint8Array(256);
  for (let i = 0; i < data.length; i++) data[i] = (i * 37 + 11) & 0xff;
  for (const basis of [0, 1, 13, 90, 255]) {
    const round = applyTrivialCipher(applyTrivialCipher(data, basis), basis);
    assert.deepEqual(round, data, `basis ${basis} should round-trip`);
  }
});

test("the trivial cipher matches newserv's reference implementation", () => {
  // Independently computed from newserv's decrypt_trivial_gci_data:
  //   key = basis + 0x80; for each byte: key = key * 5 + 1; byte ^= key
  const basis = 90;
  const input = new Uint8Array([0, 0, 0, 0, 0]);
  let key = (basis + 0x80) & 0xff;
  const expected = Array.from(input, () => {
    key = (key * 5 + 1) & 0xff;
    return key;
  });
  assert.deepEqual(Array.from(applyTrivialCipher(input, basis)), expected);
});

test("editing a card count round-trips through re-encryption", () => {
  const { seed, decrypted } = loadFixture();
  const file = new Ep3CharacterFileView(decrypted);
  const c = file.characters.find((ch) => !ch.isEmpty);

  const counts = new Uint8Array(c.cardCounts);
  counts[10] = 42;
  counts[500] = 7;
  c.setCardCounts(counts);

  const reEncrypted = encryptGciCharacterData(decrypted, seed);
  const again = new Ep3CharacterFileView(decryptGciCharacterData(reEncrypted, seed));
  const readBack = again.characters.find((ch) => !ch.isEmpty).cardCounts;
  assert.equal(readBack[10], 42);
  assert.equal(readBack[500], 7);
});

test("writing card counts leaves the rest of the file alone", () => {
  const { decrypted } = loadFixture();
  const before = new Uint8Array(decrypted);
  const file = new Ep3CharacterFileView(decrypted);
  const c = file.characters.find((ch) => !ch.isEmpty);

  const counts = new Uint8Array(c.cardCounts);
  counts[10] = (counts[10] + 1) % 100;
  c.setCardCounts(counts);

  let changed = 0;
  for (let i = 0; i < decrypted.length; i++) if (decrypted[i] !== before[i]) changed++;
  // One count byte plus at most one 16-bit checksum covering it.
  assert.ok(changed > 0 && changed <= 4, `expected a handful of changed bytes, got ${changed}`);
});

test("card count checksums are recomputed on write, reproducing the game's own strided algorithm", () => {
  const span = new Uint8Array(0x1434 - 0x158);
  for (let i = 0; i < 1000; i++) span[i] = 1;
  writeCardCountChecksums(span);
  const dv = new DataView(span.buffer, span.byteOffset, span.byteLength);
  const checksumsAt = 0x540 - 0x158;
  // Entry i sums 20 bytes starting at i*50 - the stride-50-over-runs-of-20
  // quirk newserv documents, not a full sweep of the array.
  assert.equal(dv.getUint16(checksumsAt, false), 20);
  assert.equal(dv.getUint16(checksumsAt + 2, false), 20);
});

test("decks decode as real, owned cards - which is what pins their endianness", () => {
  const { decrypted } = loadFixture();
  const file = new Ep3CharacterFileView(decrypted);
  const c = file.characters.find((ch) => !ch.isEmpty && ch.decks.some((d) => !d.isEmpty));
  const counts = c.cardCounts;
  const built = c.decks.filter((d) => !d.isEmpty);
  assert.ok(built.length > 0);

  for (const deck of built) {
    const ids = deck.cardIds;
    assert.ok(ids.length > 0 && ids.length <= 50);
    for (const id of ids) {
      assert.ok(id > 0 && id < NUM_CARD_IDS, `card id ${id} should be in range`);
      assert.ok(counts[id] > 0, `deck references card ${id} the character doesn't own`);
    }
  }
});

test("deck geometry matches the documented struct", () => {
  assert.equal(DECK_SIZE, 0x84);
  assert.equal(NUM_DECKS, 25);
  const { decrypted } = loadFixture();
  const file = new Ep3CharacterFileView(decrypted);
  assert.equal(file.characters.find((c) => !c.isEmpty).decks.length, NUM_DECKS);
});

test("rejects a buffer that isn't an Episode III character file", () => {
  assert.throws(() => new Ep3CharacterFileView(new Uint8Array(1024)), /expected 103600 bytes/);
});

test("the committed fixture carries no personal data", () => {
  const { decrypted } = loadFixture();
  const file = new Ep3CharacterFileView(decrypted);
  assert.equal(file.serialNumber, "00000000");
  assert.equal(file.accessKey, "000000000000");
  for (const c of file.characters) {
    if (c.isEmpty) continue;
    assert.match(c.name.text, /^TestHero\d$/);
    assert.equal(c.guildCardNumber, 12345678);
    assert.equal(c.autoReply.text, "");
  }
});
