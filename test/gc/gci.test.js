import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GciFile, GciSystemFile, decryptGciCharacterData, encryptGciCharacterData, GCI_HEADER_SIZE } from "../../src/gci.js";
import { GcCharacterFileView } from "../../src/gcCharacter.js";

const FIXTURES = "[external psoserver checkout]/tests/saves-gci";

function loadFixture(name) {
  return new Uint8Array(readFileSync(`${FIXTURES}/${name}`));
}

for (const prefix of ["8P-GPOJ-PSO", "8P-GPSJ-PSO3"]) {
  const isEp3 = prefix.endsWith("PSO3");
  const charName = `${prefix}_CHARACTER`;

  test(`${prefix}: GCI header checksum verifies for system/character/guildcard`, () => {
    for (const suffix of ["_SYSTEM", "_CHARACTER", "_GUILDCARD"]) {
      const bytes = loadFixture(`${prefix}${suffix}.gci`);
      const gci = new GciFile(bytes);
      assert.equal(gci.checksumCorrect, true, `${prefix}${suffix} header checksum should verify`);
    }
  });

  if (isEp3) {
    // Episode 3 character files apply an extra encryption pass over the
    // ep3_config sub-field (see newserv's Main.cc: a separate
    // `ep3_config.decrypt()` call after the generic fixed-size-section
    // decrypt), which this editor doesn't implement - openGciCharacterFile
    // deliberately rejects Ep3 character files (see gcSaveEditor.js). What
    // *is* exercised here is that the shared round1/round2 cipher and
    // checksum still check out correctly against the real Ep3 container
    // shape, even though the ep3_config bytes themselves won't match a
    // fully-decrypted reference.
    test(`${prefix}: generic round1/round2 decrypt + checksum succeeds on the Ep3 container shape`, () => {
      const sysBytes = loadFixture(`${prefix}_SYSTEM.gci`);
      const sys = new GciSystemFile(new GciFile(sysBytes).dataSection);
      const seed = sys.round1Seed;
      const gci = new GciFile(loadFixture(`${charName}.gci`));
      assert.doesNotThrow(() => decryptGciCharacterData(gci.dataSection, seed));
    });
  } else {
    test(`${prefix}: decrypted character data matches newserv's expected output byte-for-byte`, () => {
      const sysBytes = loadFixture(`${prefix}_SYSTEM.gci`);
      const sys = new GciSystemFile(new GciFile(sysBytes).dataSection);
      const seed = sys.round1Seed;

      const charBytes = loadFixture(`${charName}.gci`);
      const gci = new GciFile(charBytes);
      assert.equal(gci.dataSize, 0x1156c);

      const decrypted = decryptGciCharacterData(gci.dataSection, seed);

      // .gci files on a real memory card are block-aligned, so the file is
      // often padded past header + dataSize; only the first dataSize bytes
      // after the header are meaningful (and what newserv's CLI decrypts).
      const expectedFull = loadFixture(`${charName}-expected.gcid`);
      const expectedData = expectedFull.subarray(GCI_HEADER_SIZE, GCI_HEADER_SIZE + gci.dataSize);

      assert.equal(decrypted.length, expectedData.length);
      assert.deepEqual(Array.from(decrypted), Array.from(expectedData));

      // Header before the data section should be untouched by decryption.
      assert.deepEqual(Array.from(charBytes.subarray(0, GCI_HEADER_SIZE)), Array.from(expectedFull.subarray(0, GCI_HEADER_SIZE)));
    });
  }

  test(`${prefix}: decrypted guild card data matches newserv's expected output byte-for-byte`, () => {
    const sysBytes = loadFixture(`${prefix}_SYSTEM.gci`);
    const sys = new GciSystemFile(new GciFile(sysBytes).dataSection);
    const seed = sys.round1Seed;

    const gcdBytes = loadFixture(`${prefix}_GUILDCARD.gci`);
    const gci = new GciFile(gcdBytes);
    const decrypted = decryptGciCharacterData(gci.dataSection, seed);

    const expectedFull = loadFixture(`${prefix}_GUILDCARD-expected.gcid`);
    const expectedData = expectedFull.subarray(GCI_HEADER_SIZE, GCI_HEADER_SIZE + gci.dataSize);

    assert.deepEqual(Array.from(decrypted), Array.from(expectedData));
  });

  if (!isEp3) {
    test(`${prefix}: round-trip encrypt(decrypt(x)) reproduces the original data section exactly`, () => {
      const sysBytes = loadFixture(`${prefix}_SYSTEM.gci`);
      const sys = new GciSystemFile(new GciFile(sysBytes).dataSection);
      const seed = sys.round1Seed;

      const charBytes = loadFixture(`${charName}.gci`);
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

    test(`${prefix}: field-level view reads plausible character data`, () => {
      const sysBytes = loadFixture(`${prefix}_SYSTEM.gci`);
      const sys = new GciSystemFile(new GciFile(sysBytes).dataSection);
      const seed = sys.round1Seed;

      const charBytes = loadFixture(`${charName}.gci`);
      const gci = new GciFile(charBytes);
      const decrypted = decryptGciCharacterData(gci.dataSection, seed);

      const file = new GcCharacterFileView(decrypted);
      const nonEmpty = file.characters.filter((c) => !c.isEmpty);
      assert.ok(nonEmpty.length > 0, "expected at least one non-empty character slot");
      for (const c of nonEmpty) {
        // level is stored 0-indexed (0 = in-game "Level 1"), so 0 is a
        // legitimate value for a freshly-created character.
        assert.ok(c.level >= 0 && c.level <= 200, `implausible level ${c.level}`);
        assert.ok(c.name.text === null || c.name.text.trim().length > 0, "character name should not be blank");
      }
    });

    test(`${prefix}: field-level edit round-trips through re-encryption and re-decryption`, () => {
      const sysBytes = loadFixture(`${prefix}_SYSTEM.gci`);
      const sys = new GciSystemFile(new GciFile(sysBytes).dataSection);
      const seed = sys.round1Seed;

      const charBytes = loadFixture(`${charName}.gci`);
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
  }
}
