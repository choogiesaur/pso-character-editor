import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VmsFile } from "../../src/vms.js";
import { decryptFixedSizeSection } from "../../src/encryption.js";
import { DcCharacterView } from "../../src/dcCharacter.js";

const FIXTURE_SEED = 0x17dfa62b;

function realCharacter() {
  const bytes = new Uint8Array(readFileSync("test/dc/dc-character-fixture.vms"));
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

test("the known regions bracket exactly the pppUsername/pppPassword/bank/guildCard/symbolChats/shortcuts spans, out of 5456 total bytes", () => {
  const c = realCharacter();
  // Mapped: checksum+inventory+disp+flags/timestamps (0-1080),
  // pppUsername (1080-1108), pppPassword (1108-1124), questFlags (1124-1508),
  // bank (1508-2956), guildCard (2956-3081), guildCardTailGap (3081-3084),
  // symbolChats (3084-4140), shortcuts (4140-5420),
  // serialNumber/accessKey/round2 seed (5420-5456).
  assert.equal(c.questFlagsHex.length, (1508 - 1124) * 2);
  assert.equal(c.guildCardTailGapHex.length, (3084 - 3081) * 2);
  assert.equal(c.shortcutsHex.length, (5456 - 0x24 - 4140) * 2);
});

test("serialNumber/accessKey decode as ASCII and round-trip", () => {
  const c = realCharacter();
  assert.equal(c.serialNumber, "");
  assert.equal(c.accessKey, "");
  c.serialNumber = "AB123456";
  c.accessKey = "test1234";
  assert.equal(c.serialNumber, "AB123456");
  assert.equal(c.accessKey, "test1234");
});

test("bank decodes cleanly for this (empty-bank) fixture", () => {
  const c = realCharacter();
  assert.equal(c.bank.numItems, 0);
  assert.equal(c.bank.meseta, 0);
  assert.equal(c.bank.items.length, 60);
  assert.ok(c.bank.items.every((slot) => !slot.present));
});

test("real DC fixture: pppUsername and pppPassword decode as plain ASCII text at their fixed offsets", () => {
  const c = realCharacter();
  assert.match(c.pppUsername, /^[0-9A-Za-z.@]+$/, "expected a plausible printable identifier");
  assert.equal(c.pppPassword, "Fake");
});

test("DcCharacterView pppUsername/pppPassword round-trip through their setters", () => {
  const c = realCharacter();
  c.pppUsername = "ABCDEF012345@test.dkey";
  assert.equal(c.pppUsername, "ABCDEF012345@test.dkey"); // fits within the 28-byte field, no truncation
  c.pppPassword = "SomeName";
  assert.equal(c.pppPassword, "SomeName");
});

test("real DC fixture: symbolChats decodes named entries with MARKED English text (the classic V1/V2 default chat-shortcut phrases)", () => {
  const c = realCharacter();
  assert.equal(c.symbolChats.length, 12);
  // Slot 0 has a couple of stray non-null bytes after its name's own null
  // terminator (real data, not a decode bug - decodeMarked only trims
  // *trailing* nulls, same convention already used for GC's visual.name
  // etc.), so check its text starts with "Hello" rather than equals it.
  assert.ok(c.symbolChats[0].name.text.startsWith("Hello"));
  assert.equal(c.symbolChats[0].name.language, "latin1");
  const expectedNames = ["Good-bye", "Hurrah!", "Crying", "I'm angry!", "Help me!"];
  expectedNames.forEach((name, i) => {
    assert.equal(c.symbolChats[i + 1].name.text, name);
  });

  // present (newserv's own field name) reads cleanly as 1 for every named
  // slot and 0 for every blank one - confirms the guildCard-to-symbolChats
  // gap size (and this field's own offset within each entry) are correct;
  // a 1-byte error here previously made this read a meaningless value.
  assert.deepEqual(c.symbolChats.map((s) => s.present), [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);

  // Slots past the last named one are the game's own untouched defaults:
  // no name, and every one of them shares the exact same spec bytes -
  // real per-slot customization would vary, an untouched default wouldn't.
  const blankSlots = c.symbolChats.slice(6);
  for (const slot of blankSlots) assert.equal(slot.name.text, "");
  const specs = new Set(blankSlots.map((s) => s.specHex));
  assert.equal(specs.size, 1, "expected every blank slot to share one identical default spec");
});

test("real DC fixture: guildCard is a redundant copy of the character's own section_id/char_class/language, matching exactly", () => {
  const c = realCharacter();
  assert.equal(c.guildCard.present, true);
  assert.equal(c.guildCard.name, "Test");
  assert.equal(c.guildCard.sectionId, c.disp.visual.sectionId);
  assert.equal(c.guildCard.charClass, c.disp.visual.charClass);
  assert.equal(c.guildCard.language, 1);
});

test("DcGuildCardView fields round-trip through their setters", () => {
  const c = realCharacter();
  c.guildCard.name = "NewName";
  assert.equal(c.guildCard.name, "NewName");
  c.guildCard.guildCardNumber = 42;
  assert.equal(c.guildCard.guildCardNumber, 42);
  c.guildCard.sectionId = 5;
  assert.equal(c.guildCard.sectionId, 5);
});
