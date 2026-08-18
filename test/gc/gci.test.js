import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GciFile, GciSystemFile, decryptGciCharacterData, encryptGciCharacterData, GCI_HEADER_SIZE } from "../../src/gci.js";
import { GcCharacterFileView } from "../../src/gcCharacter.js";

const FIXTURES = "test/gc";

function loadFixture(name) {
  return new Uint8Array(readFileSync(`${FIXTURES}/${name}`));
}

test("GCI header checksum verifies for system and character fixtures", () => {
  for (const name of ["gc-system-fixture.gci", "gc-character-fixture.gci"]) {
    const gci = new GciFile(loadFixture(name));
    assert.equal(gci.checksumCorrect, true, `${name} header checksum should verify`);
  }
});

// gc-character-fixture-expected.gcid isn't a real memory-card capture - it's
// generated from gc-character-fixture.gci itself, by newserv's own
// `decrypt-gci-save` CLI (a separate C++ implementation of the same round1/
// round2 cipher + checksum this project's src/gci.js implements). Matching
// it byte-for-byte is a real independent-implementation cross-check, not
// just "this decrypts to something plausible" - see PSOSERVER_NOTES.md for
// how to regenerate it if gc-character-fixture.gci ever changes:
//   newserv decrypt-gci-save --sys=gc-system-fixture.gci gc-character-fixture.gci gc-character-fixture-expected.gcid
test("decrypted character data matches newserv's independently-generated output byte-for-byte", () => {
  const sysBytes = loadFixture("gc-system-fixture.gci");
  const sys = new GciSystemFile(new GciFile(sysBytes).dataSection);
  const seed = sys.round1Seed;

  const charBytes = loadFixture("gc-character-fixture.gci");
  const gci = new GciFile(charBytes);

  const decrypted = decryptGciCharacterData(gci.dataSection, seed);

  // .gci files on a real memory card are block-aligned, so the file is
  // often padded past header + dataSize; only the first dataSize bytes
  // after the header are meaningful (and what newserv's CLI decrypts).
  const expectedFull = loadFixture("gc-character-fixture-expected.gcid");
  const expectedData = expectedFull.subarray(GCI_HEADER_SIZE, GCI_HEADER_SIZE + gci.dataSize);

  assert.equal(decrypted.length, expectedData.length);
  assert.deepEqual(Array.from(decrypted), Array.from(expectedData));

  // Header before the data section should be untouched by decryption.
  assert.deepEqual(Array.from(charBytes.subarray(0, GCI_HEADER_SIZE)), Array.from(expectedFull.subarray(0, GCI_HEADER_SIZE)));
});

test("round-trip encrypt(decrypt(x)) reproduces the original data section exactly", () => {
  const sysBytes = loadFixture("gc-system-fixture.gci");
  const sys = new GciSystemFile(new GciFile(sysBytes).dataSection);
  const seed = sys.round1Seed;

  const charBytes = loadFixture("gc-character-fixture.gci");
  const gci = new GciFile(charBytes);
  const original = gci.dataSection;

  const decrypted = decryptGciCharacterData(original, seed);
  // Read the round2 seed that was actually embedded in this save, so
  // re-encryption reproduces the exact original ciphertext rather than a
  // functionally-equivalent one with a freshly randomized seed.
  const view = new DataView(decrypted.buffer, decrypted.byteOffset, decrypted.length);
  const round2Seed = view.getUint32(decrypted.length - 4, false);

  const reEncrypted = encryptGciCharacterData(decrypted, seed, { round2Seed });
  assert.deepEqual(Array.from(reEncrypted), Array.from(original));
});

test("field-level edit round-trips through re-encryption and re-decryption", () => {
  const sysBytes = loadFixture("gc-system-fixture.gci");
  const sys = new GciSystemFile(new GciFile(sysBytes).dataSection);
  const seed = sys.round1Seed;

  const charBytes = loadFixture("gc-character-fixture.gci");
  const gci = new GciFile(charBytes);
  const decrypted = decryptGciCharacterData(gci.dataSection, seed);

  const file = new GcCharacterFileView(decrypted);
  const c = file.characters.find((ch) => !ch.isEmpty);
  c.level = 199;
  c.meseta = 12345;
  c.disp.visual.sectionId = 3;

  const reEncrypted = encryptGciCharacterData(decrypted, seed);
  const roundTripped = decryptGciCharacterData(reEncrypted, seed);
  const file2 = new GcCharacterFileView(roundTripped);
  const c2 = file2.characters.find((ch) => !ch.isEmpty);
  assert.equal(c2.level, 199);
  assert.equal(c2.meseta, 12345);
  assert.equal(c2.disp.visual.sectionId, 3);
});
