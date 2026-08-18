import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GciFile, GciSystemFile, decryptGciCharacterData } from "../../src/gci.js";
import { GcCharacterFileView } from "../../src/gcCharacter.js";

function realCharacter() {
  const sysBytes = new Uint8Array(readFileSync("test/gc/gc-system-fixture.gci"));
  const seed = new GciSystemFile(new GciFile(sysBytes).dataSection).round1Seed;
  const charBytes = new Uint8Array(readFileSync("test/gc/gc-character-fixture.gci"));
  const gci = new GciFile(charBytes);
  const decrypted = decryptGciCharacterData(gci.dataSection, seed);
  return new GcCharacterFileView(decrypted).characters.find((c) => !c.isEmpty);
}

// Every field/region here has a known offset and size ported directly from
// newserv's PSOGCCharacterFile::Character (see the OFF map in
// src/gcCharacter.js) - these tests just confirm the still-undecoded
// regions round out toJSON() at the right sizes instead of being silently
// dropped, and sanity-check a couple of values against a real character.
test("real GC fixture: signature matches the documented 0xA205B064 magic constant", () => {
  const c = realCharacter();
  assert.equal(c.signature, 0xa205b064);
});

test("real GC fixture: previously-unexposed hex regions are present and the right size", () => {
  const c = realCharacter();
  const sizes = {
    unknownA2Hex: 0x1c,
    unknownA3Hex: 0x10,
    questFlagsHex: 0x200,
    symbolChatsHex: 0x420,
    shortcutsHex: 0x690,
    battleRecordsHex: 0x18,
    unknownA4Hex: 0x4,
    challengeRecordsHex: 0x100,
    techMenuShortcutsHex: 0x28,
    choiceSearchConfigHex: 0x18,
    unknownA6Hex: 0x10,
    offlineBattleRecordsHex: 0x18,
    unknownA7Hex: 0x4,
    unknownF6Hex: 0x4,
    unknownF7Hex: 0x4,
    unknownF8Hex: 0x4,
  };
  for (const [key, byteSize] of Object.entries(sizes)) {
    assert.equal(c[key].length, byteSize * 2, `expected ${key} to be ${byteSize} bytes`);
  }
});

test("real GC fixture: questCounters returns all 16 slots, matching individual questCounter(i) reads", () => {
  const c = realCharacter();
  const counters = c.questCounters;
  assert.equal(counters.length, 16);
  counters.forEach((v, i) => assert.equal(v, c.questCounter(i)));
});

test("toJSON() includes the previously-missing fields (flags/optionFlags/saveCount/autoReply/infoBoard)", () => {
  const c = realCharacter();
  const json = c.toJSON();
  assert.equal(json.flags, c.flags);
  assert.equal(json.optionFlags, c.optionFlags.toString(16));
  assert.equal(json.saveCount, c.saveCount);
  assert.deepEqual(json.autoReply, c.autoReply);
  assert.deepEqual(json.infoBoard, c.infoBoard);
  assert.deepEqual(json.questCounters, c.questCounters);
});
