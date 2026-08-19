import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAscii, encodeMarked } from "../../src/text.js";
import {
  decryptGcGuildCardFile,
  encryptGcGuildCardFile,
  GcGuildCardFileView,
  FILE_SIZE,
  NUM_ENTRIES,
  ENTRY_SIZE,
  CARD_SIZE,
} from "../../src/gcGuildCardFile.js";

const ENTRIES_OFFSET = 0xc4;
const BLOCKED_OFFSET = 0xd2c4;
const CARD = { player_tag: 0, guild_card_number: 4, name: 8, description: 0x20, present: 0x8c, language: 0x8d, section_id: 0x8e, char_class: 0x8f };
const COMMENT_OFFSET = 0x94;

function writeCard(plain, dv, o, card) {
  dv.setUint32(o + CARD.player_tag, 0x00010000, false);
  dv.setUint32(o + CARD.guild_card_number, card.guildCardNumber, false);
  plain.set(encodeAscii(card.name, 0x18), o + CARD.name);
  plain.set(encodeMarked(card.description ?? "", 0x6c, "latin1"), o + CARD.description);
  plain[o + CARD.present] = 1;
  plain[o + CARD.language] = card.language;
  plain[o + CARD.section_id] = card.sectionId;
  plain[o + CARD.char_class] = card.charClass;
}

function makePlaintext(cards, { blocked = [], creationTimestamp = 100000000 } = {}) {
  const plain = new Uint8Array(FILE_SIZE);
  const dv = new DataView(plain.buffer);
  cards.forEach((card, i) => {
    const o = ENTRIES_OFFSET + i * ENTRY_SIZE;
    writeCard(plain, dv, o, card);
    if (card.comment) plain.set(encodeMarked(card.comment, 0x6c, "latin1"), o + COMMENT_OFFSET);
  });
  blocked.forEach((card, i) => writeCard(plain, dv, BLOCKED_OFFSET + i * CARD_SIZE, card));
  dv.setUint32(0xe284, creationTimestamp, false);
  return plain;
}

const CARDS = [
  { guildCardNumber: 42000001, name: "TEST ONE", description: "first card", comment: "met in forest", language: 1, sectionId: 5, charClass: 2 },
  { guildCardNumber: 42000002, name: "TEST TWO", description: "second card", language: 0, sectionId: 9, charClass: 3 },
];

const SEED = 0x1a2b3c4d; // stands in for a system file's creation timestamp

test("decrypts a GC guild card file and reads back every card", () => {
  const plain = makePlaintext(CARDS);
  const encrypted = encryptGcGuildCardFile(plain, SEED, { round2Seed: 0xdeadbeef });

  const decrypted = decryptGcGuildCardFile(encrypted, SEED);
  assert.notEqual(decrypted, null);
  // The checksum and round-2 seed are rewritten on every encrypt, so only the
  // body between them is expected to survive unchanged.
  assert.deepEqual(decrypted.subarray(4, FILE_SIZE - 4), plain.subarray(4, FILE_SIZE - 4));

  const view = new GcGuildCardFileView(decrypted);
  assert.equal(view.entries.length, NUM_ENTRIES);
  assert.equal(view.presentEntries.length, CARDS.length);
  CARDS.forEach((expected, i) => {
    const card = view.entry(i);
    assert.equal(card.name, expected.name);
    assert.equal(card.guildCardNumber, expected.guildCardNumber);
    assert.equal(card.sectionId, expected.sectionId);
    assert.equal(card.charClass, expected.charClass);
    assert.equal(card.description.text, expected.description);
  });
  assert.equal(view.comment(0).text, "met in forest");
  assert.equal(view.comment(1).text, "");
});

test("reads timestamps against the GameCube epoch, not the Unix epoch", () => {
  const plain = makePlaintext(CARDS, { creationTimestamp: 100000000 });
  const view = new GcGuildCardFileView(decryptGcGuildCardFile(encryptGcGuildCardFile(plain, SEED), SEED));
  assert.equal(view.creationTimestamp, 100000000);
  assert.equal(view.creationTime, "2003-03-03T09:46:40.000Z");
});

test("reads the blocked sender list", () => {
  const blocked = [{ guildCardNumber: 42009999, name: "NUISANCE", language: 1, sectionId: 0, charClass: 0 }];
  const plain = makePlaintext(CARDS, { blocked });
  const view = new GcGuildCardFileView(decryptGcGuildCardFile(encryptGcGuildCardFile(plain, SEED), SEED));
  assert.equal(view.blockedSenders.length, 1);
  assert.equal(view.blockedSenders[0].name, "NUISANCE");
});

test("returns null for the wrong seed rather than garbage", () => {
  const encrypted = encryptGcGuildCardFile(makePlaintext(CARDS), SEED);
  assert.equal(decryptGcGuildCardFile(encrypted, 0x12345678), null);
});

test("returns null for a section that isn't a guild card file at all", () => {
  assert.equal(decryptGcGuildCardFile(new Uint8Array(1024), SEED), null);
});

test("an edited card re-encrypts and decrypts back", () => {
  const plain = makePlaintext(CARDS);
  const decrypted = decryptGcGuildCardFile(encryptGcGuildCardFile(plain, SEED), SEED);
  new GcGuildCardFileView(decrypted).entry(0).name = "RENAMED";
  const again = decryptGcGuildCardFile(encryptGcGuildCardFile(decrypted, SEED), SEED);
  assert.notEqual(again, null);
  assert.equal(new GcGuildCardFileView(again).entry(0).name, "RENAMED");
});
