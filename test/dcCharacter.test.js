import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VmsFile } from "../src/vms.js";
import { decryptFixedSizeSection } from "../src/encryption.js";
import { DcCharacterView } from "../src/dcCharacter.js";

const FIXTURE_SEED = 0x17dfa62b;

function realCharacter() {
  const bytes = new Uint8Array(readFileSync("test/dc-character-fixture.vms"));
  const vms = new VmsFile(bytes);
  const decrypted = decryptFixedSizeSection(vms.dataSection, FIXTURE_SEED, false, { skipChecksum: false });
  return new DcCharacterView(decrypted);
}

// This layout isn't documented anywhere (see src/dcCharacter.js's file
// comment) - it was reverse-engineered from newserv's PC character struct
// (PC and DC share the same little-endian "DCPCV3" display-data format)
// and confirmed against this real fixture. These tests pin the specific
// values found there as a regression check, not just "some plausible name
// decoded" - if the offsets were wrong, the odds of every one of these
// landing on a simultaneously plausible name, a level-appropriate stat
// spread, a sensible play time, and the exact 0xA205B064 GC signature
// constant are vanishingly small.
test("real DC fixture: name lands exactly where the reverse-engineered layout predicts", () => {
  const c = realCharacter();
  assert.equal(c.name.text, "Test");
});

test("real DC fixture: signature matches the exact magic constant documented for GC's own struct", () => {
  const c = realCharacter();
  assert.equal(c.signature, 0xa205b064);
});

test("real DC fixture: stats/level/experience/meseta/play time are all internally consistent", () => {
  const c = realCharacter();
  assert.equal(c.level, 7);
  assert.ok(c.disp.experience > 0 && c.disp.experience < 5000, "expected a small experience value for a level-7 character");
  assert.equal(c.meseta, 7543);
  assert.ok(c.playTimeSeconds > 0 && c.playTimeSeconds < 100000, "expected a plausible early-game play time");
  const stats = c.disp.stats.toJSON();
  for (const key of ["atp", "mst", "evp", "hp", "dfp", "ata", "lck"]) {
    assert.ok(stats[key] > 0 && stats[key] < 200, `expected a plausible low-level ${key}, got ${stats[key]}`);
  }
});

test("real DC fixture: inventory decodes real items across multiple categories using the same item logic GC uses", () => {
  const c = realCharacter();
  assert.equal(c.inventory.numItems, 23);
  const items = c.inventory.items.filter((s) => s.present).map((s) => s.data.category);
  // A believable early-game inventory should span more than one category -
  // if the byte offsets were wrong, decoded categories would either be
  // constant garbage or all >4 (invalid).
  assert.ok(items.every((cat) => cat <= 4), "every decoded category byte should be a valid item category (0-4)");
  assert.ok(new Set(items).size > 1, "expected more than one distinct item category in a real inventory");

  const weapon = c.inventory.items.find((s) => s.present && s.data.category === 0x00);
  assert.ok(weapon, "expected at least one weapon");
  assert.equal(weapon.equipped, true);

  const mag = c.inventory.items.find((s) => s.present && s.data.category === 0x02);
  assert.ok(mag, "expected at least one mag");

  const tool = c.inventory.items.find((s) => s.present && s.data.category === 0x03);
  assert.ok(tool, "expected at least one tool");
  assert.ok(tool.amount >= 1, "expected a plausible stack amount");
});

test("DcCharacterView fields round-trip through their setters", () => {
  const c = realCharacter();
  c.name = "NewName";
  assert.equal(c.name.text, "NewName");
  c.level = 42;
  assert.equal(c.level, 42);
  c.meseta = 12345;
  assert.equal(c.meseta, 12345);
  c.playTimeSeconds = 999;
  assert.equal(c.playTimeSeconds, 999);
});

test("unmappedHex covers exactly the trailing, not-yet-understood region of the data section", () => {
  const c = realCharacter();
  // 1080 bytes mapped (checksum + inventory + disp + flags/timestamps), out
  // of 5456 total.
  assert.equal(c.unmappedHex.length, (5456 - 1080) * 2);
});
