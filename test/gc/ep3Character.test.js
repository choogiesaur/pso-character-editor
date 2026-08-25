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

test("setCardIds writes a deck body and re-terminates it", () => {
  const { decrypted } = loadFixture();
  const file = new Ep3CharacterFileView(decrypted);
  const c = file.characters.find((ch) => !ch.isEmpty && ch.decks.some((d) => !d.isEmpty));
  const deck = c.decks.find((d) => !d.isEmpty);
  const originalLength = deck.cardIds.length;

  const sc = deck.cardIds[0];
  const shorter = [sc, 9, 15];
  deck.setCardIds(shorter);
  assert.deepEqual(deck.cardIds, shorter);

  const longer = [sc, 9, 15, 341, 582, 582, 582];
  deck.setCardIds(longer);
  assert.deepEqual(deck.cardIds, longer);
  assert.ok(longer.length !== originalLength, "test should exercise a different length than the fixture's own deck");

  assert.throws(() => deck.setCardIds(new Array(50).fill(1)), /at most 49/);
});

test("clear empties a deck slot, and setCardIds can fill it again", () => {
  const { decrypted } = loadFixture();
  const file = new Ep3CharacterFileView(decrypted);
  const c = file.characters.find((ch) => !ch.isEmpty && ch.decks.some((d) => !d.isEmpty));
  const deck = c.decks.find((d) => !d.isEmpty);
  const sc = deck.cardIds[0];

  deck.clear();
  assert.equal(deck.isEmpty, true);
  assert.deepEqual(deck.cardIds, []);

  deck.setCardIds([sc]);
  assert.equal(deck.isEmpty, false);
  assert.deepEqual(deck.cardIds, [sc]);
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

// ---------------------------------------------------------------- round trip

// Everything above works on the decrypted struct. These exercise the bytes a
// user actually gets from the download button and hands back to the editor,
// which is where a mistake would quietly corrupt somebody's save.

// assert.deepEqual on ~112KB of typed array spends minutes building a diff
// when it fails, so compare by hand and report just the first mismatch.
function assertBytesEqual(actual, expected, what) {
  assert.equal(actual.length, expected.length, `${what}: length differs`);
  for (let i = 0; i < expected.length; i++) {
    if (actual[i] !== expected[i]) {
      assert.fail(`${what}: first difference at 0x${i.toString(16)} (${actual[i]} != ${expected[i]})`);
    }
  }
}

// The page's download button, reproduced exactly. round2Seed is normally
// random - the game rerolls it on every save - so tests that need repeatable
// ciphertext pin it.
function downloadBytes(gci, decrypted, seed, options = {}) {
  const encrypted = encryptGciCharacterData(decrypted, seed, options);
  const out = gci.raw.slice();
  const outGci = new GciFile(out);
  outGci.setDataSection(encrypted);
  outGci.recomputeChecksum();
  return out;
}

// The page's loader, reproduced exactly.
function reimport(bytes, seed) {
  const gci = new GciFile(new Uint8Array(bytes));
  return { gci, decrypted: decryptGciCharacterData(gci.dataSection, seed) };
}

test("downloading an unedited save changes only the checksum and the reseed field", () => {
  const { seed, gci, decrypted } = loadFixture();
  const back = reimport(downloadBytes(gci, decrypted, seed), seed);

  // A saved file is never byte-identical to the one loaded, and that is
  // correct rather than a bug: the game rerolls a random round-2 seed into the
  // last four bytes on every save and recomputes the CRC-32 at offset 0 over
  // the result, so both fields move every time. Everything between them is
  // the actual save content and must come back untouched.
  const reseedOffset = decrypted.length - 4;
  const moved = [];
  for (let i = 0; i < decrypted.length; i++) {
    if (decrypted[i] !== back.decrypted[i]) moved.push(i);
  }
  assert.ok(
    moved.every((i) => i < 4 || i >= reseedOffset),
    `only the checksum and reseed field may change, but 0x${moved.find((i) => i >= 4 && i < reseedOffset)?.toString(16)} did`
  );
  assertBytesEqual(
    back.decrypted.subarray(4, reseedOffset),
    decrypted.subarray(4, reseedOffset),
    "save content between the checksum and the reseed field"
  );
});

test("the container around the data survives a download untouched", () => {
  const { seed, gci, decrypted } = loadFixture();
  const out = downloadBytes(gci, decrypted, seed);
  assertBytesEqual(out.subarray(0, 0x2080), gci.raw.subarray(0, 0x2080), "GCI header");
  const back = reimport(out, seed);
  assert.equal(back.gci.dataType, GciDataType.EP3_CHARACTER);
  assert.equal(back.gci.dataSize, gci.dataSize);
  assert.equal(back.gci.internalFileName.text, gci.internalFileName.text);
  assert.ok(back.gci.checksumCorrect, "the GCI checksum must be recomputed on write");
});

test("pinning the round-2 seed makes a download reproducible", () => {
  const { seed, gci, decrypted } = loadFixture();
  const a = downloadBytes(gci, decrypted, seed, { round2Seed: 0x12345678 });
  const b = downloadBytes(gci, decrypted, seed, { round2Seed: 0x12345678 });
  assertBytesEqual(a, b, "two downloads with the same round-2 seed");
  // ...and rerolling it is what makes ordinary downloads differ.
  const c = downloadBytes(gci, decrypted, seed, { round2Seed: 0x87654321 });
  assert.notEqual(Buffer.compare(Buffer.from(a), Buffer.from(c)), 0);
});

test("an edited card count survives download and re-import", () => {
  const { seed, gci, decrypted } = loadFixture();
  const c = new Ep3CharacterFileView(decrypted).characters.find((ch) => !ch.isEmpty);
  const counts = new Uint8Array(c.cardCounts);
  counts[10] = 42;
  counts[500] = 7;
  c.setCardCounts(counts);

  const back = reimport(downloadBytes(gci, decrypted, seed), seed);
  const rc = new Ep3CharacterFileView(back.decrypted).characters.find((ch) => !ch.isEmpty);
  assert.equal(rc.cardCounts[10], 42);
  assert.equal(rc.cardCounts[500], 7);
});

test("repeated edit/download/re-import cycles don't accumulate drift", () => {
  const { seed, gci } = loadFixture();
  let currentGci = gci;
  let currentDecrypted = loadFixture().decrypted;

  for (let round = 1; round <= 3; round++) {
    const c = new Ep3CharacterFileView(currentDecrypted).characters.find((ch) => !ch.isEmpty);
    const counts = new Uint8Array(c.cardCounts);
    counts[100 + round] = round * 3;
    c.setCardCounts(counts);

    const back = reimport(downloadBytes(currentGci, currentDecrypted, seed), seed);
    currentGci = back.gci;
    currentDecrypted = back.decrypted;

    const rc = new Ep3CharacterFileView(currentDecrypted).characters.find((ch) => !ch.isEmpty);
    for (let r = 1; r <= round; r++) {
      assert.equal(rc.cardCounts[100 + r], r * 3, `edit from round ${r} was lost by round ${round}`);
    }
  }

  // Nothing the editor never touched may have moved.
  const original = new Ep3CharacterFileView(loadFixture().decrypted);
  const final = new Ep3CharacterFileView(currentDecrypted);
  assert.equal(final.characters.length, original.characters.length);
  for (let i = 0; i < final.characters.length; i++) {
    assert.equal(final.characters[i].isEmpty, original.characters[i].isEmpty);
    if (!final.characters[i].isEmpty) {
      assert.equal(final.characters[i].signature, original.characters[i].signature);
    }
  }
});

test("editing card counts leaves every deck intact through a download", () => {
  const { seed, gci, decrypted } = loadFixture();
  const deckSnapshot = (view) =>
    view.characters.find((ch) => !ch.isEmpty).decks.map((d) => ({ name: d.name.text, cards: [...d.cardIds] }));
  const before = deckSnapshot(new Ep3CharacterFileView(decrypted));

  const c = new Ep3CharacterFileView(decrypted).characters.find((ch) => !ch.isEmpty);
  const counts = new Uint8Array(c.cardCounts);
  counts[10] = 99;
  c.setCardCounts(counts);

  const back = reimport(downloadBytes(gci, decrypted, seed), seed);
  assert.deepEqual(deckSnapshot(new Ep3CharacterFileView(back.decrypted)), before);
});

test("re-importing a downloaded save with the wrong seed is rejected, not silently wrong", () => {
  const { seed, gci, decrypted } = loadFixture();
  const out = downloadBytes(gci, decrypted, seed);
  // The decrypted section carries its own checksum, so a bad seed fails loudly
  // rather than handing the editor a file full of plausible-looking garbage.
  assert.throws(() => reimport(out, (seed ^ 0x1234) >>> 0), /checksum/i);
});

test("a freshly loaded save carries no provenance record", () => {
  const { decrypted } = loadFixture();
  for (const ch of new Ep3CharacterFileView(decrypted).characters) {
    if (!ch.isEmpty) assert.equal(ch.provenance, null);
  }
});

test("provenance survives a download and re-import, and counts revisions", () => {
  const { seed, gci, decrypted } = loadFixture();
  const c = new Ep3CharacterFileView(decrypted).characters.find((ch) => !ch.isEmpty);
  c.recordProvenance();
  assert.deepEqual(c.provenance, { revisions: 1 });

  const back = reimport(downloadBytes(gci, decrypted, seed), seed);
  const rc = new Ep3CharacterFileView(back.decrypted).characters.find((ch) => !ch.isEmpty);
  assert.deepEqual(rc.provenance, { revisions: 1 });

  rc.recordProvenance();
  assert.deepEqual(rc.provenance, { revisions: 2 });
  const again = reimport(downloadBytes(back.gci, back.decrypted, seed), seed);
  assert.deepEqual(
    new Ep3CharacterFileView(again.decrypted).characters.find((ch) => !ch.isEmpty).provenance,
    { revisions: 2 }
  );
});

test("recording provenance disturbs nothing else in the save", () => {
  const { decrypted } = loadFixture();
  const before = new Uint8Array(decrypted);
  const c = new Ep3CharacterFileView(decrypted).characters.find((ch) => !ch.isEmpty);

  const countsBefore = new Uint8Array(c.cardCounts);
  const decksBefore = c.decks.map((d) => ({ name: d.name.text, cards: [...d.cardIds] }));
  c.recordProvenance();

  assert.deepEqual(new Uint8Array(c.cardCounts), countsBefore);
  assert.deepEqual(c.decks.map((d) => ({ name: d.name.text, cards: [...d.cardIds] })), decksBefore);

  const moved = [];
  for (let i = 0; i < decrypted.length; i++) if (decrypted[i] !== before[i]) moved.push(i);
  assert.ok(moved.length > 0, "the record must actually be written");
  assert.ok(moved.length <= 8, `expected at most 8 bytes to move, got ${moved.length}`);
  const lo = Math.min(...moved);
  const hi = Math.max(...moved);
  assert.ok(hi - lo < 8, `changed bytes must be contiguous, spanned ${lo}..${hi}`);
});

test("the game's own rare-card tokens still agree with the counts after a download", () => {
  const { seed, gci, decrypted } = loadFixture();
  const c = new Ep3CharacterFileView(decrypted).characters.find((ch) => !ch.isEmpty);
  c.recordProvenance();
  const back = reimport(downloadBytes(gci, decrypted, seed), seed);
  const rc = new Ep3CharacterFileView(back.decrypted).characters.find((ch) => !ch.isEmpty);

  // Sega's own anti-cheat: rare cards carry a token each, and the count in
  // card_counts must match the number of valid tokens for that card. Nothing
  // this editor writes may disturb that on a save whose counts weren't edited.
  const plain = rc.readSpan();
  const dv = new DataView(plain.buffer, plain.byteOffset, plain.length);
  const at = 0x05a4 - 0x0158;
  const perCard = new Map();
  for (let i = 0; i < 450; i++) {
    const v = dv.getBigUint64(at + i * 8, false);
    if (v === 0n) continue;
    const p = Number((v >> 44n) & 0xfffn);
    if (p < 1009 || p > 2039) continue;
    const id = Number((v & 0xfffffffffffn) % BigInt(p));
    perCard.set(id, (perCard.get(id) ?? 0) + 1);
  }
  assert.ok(perCard.size > 0, "the fixture should carry rare-card tokens");
  for (const [id, n] of perCard) {
    assert.equal(rc.cardCounts[id], n, `card ${id}: count and rare tokens disagree`);
  }
});
