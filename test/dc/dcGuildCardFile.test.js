import { test } from "node:test";
import assert from "node:assert/strict";
import { PSOV2Encryption, ShuffleTables, encryptFixedSizeSection } from "../../src/encryption.js";
import { crc32 } from "../../src/binary.js";
import { encodeAscii, encodeMarked } from "../../src/text.js";
import {
  decryptGuildCardFile,
  DcGuildCardFileView,
  FILE_SIZE,
  ENCRYPTED_SIZE,
  CHECKSUM_LENGTH_V1,
  CHECKSUM_LENGTH_V2,
  isV2Description,
  NUM_ENTRIES,
  ENTRY_SIZE,
  dcTimestampToDate,
} from "../../src/dcGuildCardFile.js";

const ENTRIES_OFFSET = 4;
const CARD = { player_tag: 0, guild_card_number: 4, name: 8, description: 0x20, present: 0x79, language: 0x7a, section_id: 0x7b, char_class: 0x7c };

// Builds a plausible guild card file: a handful of cards at the front and the
// remaining slots empty, which is what a real one looks like.
function makePlaintext(cards) {
  const plain = new Uint8Array(FILE_SIZE);
  const dv = new DataView(plain.buffer);

  cards.forEach((card, i) => {
    const o = ENTRIES_OFFSET + i * ENTRY_SIZE;
    dv.setUint32(o + CARD.player_tag, 0x00010000, true);
    dv.setUint32(o + CARD.guild_card_number, card.guildCardNumber, true);
    plain.set(encodeAscii(card.name, 0x18), o + CARD.name);
    plain.set(encodeMarked(card.description, 0x48, "latin1"), o + CARD.description);
    plain[o + CARD.present] = 1;
    plain[o + CARD.language] = card.language;
    plain[o + CARD.section_id] = card.sectionId;
    plain[o + CARD.char_class] = card.charClass;
  });

  dv.setInt16(0x3204, -30, true); // music volume
  dv.setInt8(0x3206, -10); // sound volume
  plain[0x3207] = 1; // English
  dv.setUint32(0x3208, 540000, true); // server time delta
  dv.setUint32(0x320c, 1600000000, true); // creation timestamp
  plain[0x3214] = 0x01; // an event flag, in the unencrypted trailer
  plain[FILE_SIZE - 1] = 0x7f;
  return plain;
}

// Encrypts the way the game does, including the quirk this format turns on:
// the checksum covers only the first 0x1550 bytes of a 0x3214-byte section,
// and the trailing 0x100 bytes are left in the clear.
function encrypt(plain, round1Seed, shuffleSeed, round2Seed) {
  const section = plain.slice(0, ENCRYPTED_SIZE);
  const dv = new DataView(section.buffer);
  dv.setUint32(0, 0, true);
  dv.setUint32(0x3210, round2Seed, true);
  dv.setUint32(0, crc32(section.subarray(0, CHECKSUM_LENGTH_V1)), true);

  const encrypted = encryptFixedSizeSection(section, round1Seed, false, {
    round2Seed,
    writeChecksum: false,
    shuffleTables: new ShuffleTables(new PSOV2Encryption(shuffleSeed)),
  });

  const out = new Uint8Array(FILE_SIZE);
  out.set(encrypted, 0);
  out.set(plain.subarray(ENCRYPTED_SIZE), ENCRYPTED_SIZE);
  return out;
}

const CARDS = [
  { guildCardNumber: 42000001, name: "TEST ONE", description: "first card", language: 1, sectionId: 5, charClass: 2 },
  { guildCardNumber: 42000002, name: "TEST TWO", description: "second card", language: 4, sectionId: 9, charClass: 3 },
  { guildCardNumber: 42000003, name: "TEST THREE", description: "", language: 1, sectionId: 0, charClass: 0 },
];

test("decrypts a guild card file and reads back every card", () => {
  const seed = 0x51c2e6a9;
  const plain = makePlaintext(CARDS);
  const file = encrypt(plain, seed, seed, 0xdeadbeef);

  const result = decryptGuildCardFile(file, { knownSeed: seed });
  assert.notEqual(result, null);
  assert.deepEqual(result.plaintext.subarray(4, ENCRYPTED_SIZE - 4), plain.subarray(4, ENCRYPTED_SIZE - 4));

  const view = new DcGuildCardFileView(result.plaintext);
  assert.equal(view.presentEntries.length, CARDS.length);
  CARDS.forEach((expected, i) => {
    const card = view.entry(i);
    assert.equal(card.name, expected.name);
    assert.equal(card.guildCardNumber, expected.guildCardNumber);
    assert.equal(card.sectionId, expected.sectionId);
    assert.equal(card.charClass, expected.charClass);
  });
  assert.equal(view.musicVolume, -30);
  assert.equal(view.soundVolume, -10);
  assert.equal(view.languageName, "English");
  assert.equal(view.creationTimestamp, 1600000000);
});

test("recovers the seed on its own, including when the shuffle seed differs", () => {
  const round1Seed = 0x3c9f2a17;
  const file = encrypt(makePlaintext(CARDS), round1Seed, 0x2a175e40, 0x12345678);

  const result = decryptGuildCardFile(file);
  assert.notEqual(result, null);
  // Bit 31 can't be pinned down from this file alone - the checksum covers too
  // little of it - and both values decrypt identically, so only the rest is
  // required to match.
  assert.equal(result.round1Seed & 0x7fffffff, round1Seed & 0x7fffffff);
  assert.equal(new DcGuildCardFileView(result.plaintext).presentEntries.length, CARDS.length);
});

test("leaves the unencrypted event flags in the trailer untouched", () => {
  const seed = 0x0f27ab63;
  const plain = makePlaintext(CARDS);
  const result = decryptGuildCardFile(encrypt(plain, seed, 0x74e10c95, 0x0badf00d), { knownSeed: seed });
  assert.deepEqual(new DcGuildCardFileView(result.plaintext).eventFlags, plain.subarray(ENCRYPTED_SIZE, FILE_SIZE));
});

test("rejects a seed that doesn't fit the file", () => {
  const file = encrypt(makePlaintext(CARDS), 0x6d3b90f4, 0x6d3b90f4, 0x5555aaaa);
  assert.equal(decryptGuildCardFile(file, { knownSeed: 0x12345678 }), null);
});

test("gives up rather than returning a wrong answer for data it cannot recover", () => {
  const noise = new Uint8Array(FILE_SIZE);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 197 + 61) & 0xff;
  assert.equal(decryptGuildCardFile(noise), null);
});

test("an empty guild card file decrypts to no cards at all", () => {
  const seed = 0x8b41d70e;
  const result = decryptGuildCardFile(encrypt(makePlaintext([]), seed, 0x7f10a3b5, 0xabcdef01), { knownSeed: seed });
  assert.notEqual(result, null);
  const view = new DcGuildCardFileView(result.plaintext);
  assert.equal(view.presentEntries.length, 0);
  assert.equal(view.entries.length, NUM_ENTRIES);
});

test("distinguishes V2 files by their description, not a PSO2 prefix", () => {
  // The real strings, from a V1 and a V2 card. "PSO2" never appears in either,
  // so a startsWith("PSO2") test silently classifies every V2 file as V1.
  assert.equal(isV2Description("PSOV2/GUILD_CARD"), true);
  assert.equal(isV2Description("PSOV2/MAIN_DATA "), true);
  assert.equal(isV2Description("PSO/GUILD_CARD  "), false);
  assert.equal(isV2Description("PSO/MAIN_DATA   "), false);
  assert.equal(isV2Description(undefined), false);
});

test("a V2 file checksums 0x16fc bytes, and the V1 length rejects it", () => {
  const seed = 0x2f8c41d5;
  // Same construction as encrypt() above, but checksummed over the V2 length.
  const section = new Uint8Array(ENCRYPTED_SIZE);
  const sv = new DataView(section.buffer);
  sv.setUint32(0x3210, 0x0badf00d, true);
  sv.setUint32(0, crc32(section.subarray(0, CHECKSUM_LENGTH_V2)), true);
  const encrypted = encryptFixedSizeSection(section, seed, false, {
    round2Seed: 0x0badf00d,
    writeChecksum: false,
    shuffleTables: new ShuffleTables(new PSOV2Encryption(seed)),
  });
  const file = new Uint8Array(FILE_SIZE);
  file.set(encrypted, 0);

  assert.notEqual(decryptGuildCardFile(file, { knownSeed: seed, isV2: true }), null);
  assert.equal(decryptGuildCardFile(file, { knownSeed: seed, isV2: false }), null);
  assert.notEqual(CHECKSUM_LENGTH_V2, CHECKSUM_LENGTH_V1);
});

test("reads timestamps against the Dreamcast epoch, not the Unix epoch", () => {
  // 1998-11-27 is the date a Dreamcast's clock falls back to with a flat
  // battery, and real saves made in that state land exactly on it - which is
  // what pins the epoch down.
  assert.equal(dcTimestampToDate(1543281454).toISOString(), "1998-11-27T01:17:34.000Z");
  // A save made today in an emulator reads as today, not 20 years hence.
  assert.equal(dcTimestampToDate(2418164894).toISOString(), "2026-08-18T00:28:14.000Z");

  const seed = 0x4a17c3e2;
  const plain = makePlaintext(CARDS);
  new DataView(plain.buffer).setUint32(0x320c, 1543281454, true);
  const result = decryptGuildCardFile(encrypt(plain, seed, seed, 0x1234abcd), { knownSeed: seed });
  assert.equal(new DcGuildCardFileView(result.plaintext).creationTime, "1998-11-27T01:17:34.000Z");
});
