import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ItemDataView } from "../src/itemData.js";
import { MagStatsView } from "../src/magStats.js";
import {
  WeaponDetailsView,
  ArmorOrShieldDetailsView,
  UnitDetailsView,
  ToolDetailsView,
  TechDiskDetailsView,
  techDiskDescription,
  isSRankWeaponType,
  maxToolStackSize,
} from "../src/itemDetails.js";

function bytesFromHex(hex, totalLen = 20) {
  const out = new Uint8Array(totalLen);
  for (let i = 0; i < hex.length / 2; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

// All fixtures below are real items pulled from a user's actual GC save
// (test/gc/gc-character-fixture.gci, character slot 3), with any
// personally-identifying details (like the owning character's name) kept
// out of this file.

test("TWIN: an S-rank weapon decodes its packed custom name correctly", () => {
  const b = bytesFromHex("007c00fa000002854e800000");
  const w = new WeaponDetailsView(b, 0);
  assert.equal(w.isSRank, true);
  assert.equal(w.grind, 250);
  assert.equal(w.sRankSpecialId, 0);
  assert.equal(w.sRankSpecialName, null);
  assert.equal(w.customName, "TEST");
});

test("DRAGON SLAYER: an ordinary weapon's percentage bonuses decode correctly", () => {
  const b = bytesFromHex("00020722000002190437030f");
  const w = new WeaponDetailsView(b, 0);
  assert.equal(w.isSRank, false);
  assert.equal(w.grind, 34);
  assert.equal(w.isUnidentified, false);
  assert.equal(w.specialId, 0);
  assert.deepEqual(w.percentages, { native: 0, aBeast: 25, machine: 15, dark: 55, hit: 0 });
});

test("weapon custom name round-trips through encode/decode", () => {
  const b = new Uint8Array(20);
  const w = new WeaponDetailsView(b, 0);
  for (const name of ["A", "ABCDEFGH", "TEST", ""]) {
    w.customName = name;
    assert.equal(w.customName, name);
  }
});

test("weapon percentages round-trip and reject more than 3 at once", () => {
  const b = new Uint8Array(20);
  const w = new WeaponDetailsView(b, 0);
  w.setPercentages({ aBeast: 25, machine: 15, dark: 55 });
  assert.deepEqual(w.percentages, { native: 0, aBeast: 25, machine: 15, dark: 55, hit: 0 });
  assert.throws(() => w.setPercentages({ native: 1, aBeast: 1, machine: 1, dark: 1, hit: 1 }));
});

test("weapon special ID/name and grind round-trip", () => {
  const b = new Uint8Array(20);
  b[1] = 0x01; // not an S-rank type range
  const w = new WeaponDetailsView(b, 0);
  w.grind = 12;
  w.specialId = 5; // "Heart"
  w.isUnidentified = true;
  assert.equal(w.grind, 12);
  assert.equal(w.specialName, "Heart");
  assert.equal(w.isUnidentified, true);
});

test("DF FIELD: armor slots/DEF/EVP decode correctly", () => {
  const b = bytesFromHex("01012a000004300004000000");
  const a = new ArmorOrShieldDetailsView(b, 0);
  assert.equal(a.isShield, false);
  assert.equal(a.slots, 4);
  assert.equal(a.defenseBonus, 48);
  assert.equal(a.evasionBonus, 4);
});

test("Celestial Shield: shield DEF/EVP decode correctly (no slots)", () => {
  const b = bytesFromHex("010214000000040001000000");
  const a = new ArmorOrShieldDetailsView(b, 0);
  assert.equal(a.isShield, true);
  assert.equal(a.defenseBonus, 4);
  assert.equal(a.evasionBonus, 1);
});

test("armor/shield fields round-trip", () => {
  const b = new Uint8Array(20);
  const a = new ArmorOrShieldDetailsView(b, 0);
  a.slots = 3;
  a.defenseBonus = -5;
  a.evasionBonus = 20;
  assert.equal(a.slots, 3);
  assert.equal(a.defenseBonus, -5);
  assert.equal(a.evasionBonus, 20);
});

test("unit modifier round-trips", () => {
  const b = new Uint8Array(20);
  const u = new UnitDetailsView(b, 0);
  u.modifier = -30;
  assert.equal(u.modifier, -30);
});

test("a unit's slot index takes over the byte that held its gift wrapping", () => {
  const b = new Uint8Array(20);
  b.set([0x01, 0x03]);
  const item = new ItemDataView(b, 0);
  const u = new UnitDetailsView(b, 0);
  item.isWrapped = true;
  u.equippedSlotIndex = 2;
  assert.equal(u.equippedSlotIndex, 2);
  assert.equal(item.isWrapped, false);
});

test("tech disk technique/level decode correctly (real disks from a fixture character's bank)", () => {
  // "Anti" level 6: data1[2]=0x05 (0-indexed level), data1[4]=0x10 (technique 16 = Anti).
  const anti = new TechDiskDetailsView(bytesFromHex("030205001000000000000000"), 0);
  assert.equal(anti.techniqueName, "Anti");
  assert.equal(anti.level, 6);
  assert.equal(techDiskDescription(anti), "Anti Lv.6");

  // "Megid" level 20: data1[2]=0x13, data1[4]=0x12 (technique 18 = Megid).
  const megid = new TechDiskDetailsView(bytesFromHex("030213001200000000000000"), 0);
  assert.equal(techDiskDescription(megid), "Megid Lv.20");
});

test("tech disk technique/level round-trip through their setters", () => {
  const b = new Uint8Array(20);
  const disk = new TechDiskDetailsView(b, 0);
  disk.technique = 9; // Grants
  disk.level = 15;
  assert.equal(disk.techniqueName, "Grants");
  assert.equal(disk.level, 15);
  assert.equal(techDiskDescription(disk), "Grants Lv.15");
});

test("tech disk description hides the level for Ryuker/Reverser at level 1 only, matching newserv's describe_item", () => {
  const b = new Uint8Array(20);
  const disk = new TechDiskDetailsView(b, 0);
  disk.technique = 14; // Ryuker
  disk.level = 1;
  assert.equal(techDiskDescription(disk), "Ryuker");
  disk.level = 2;
  assert.equal(techDiskDescription(disk), "Ryuker Lv.2");

  disk.technique = 17; // Reverser
  disk.level = 1;
  assert.equal(techDiskDescription(disk), "Reverser");

  disk.technique = 15; // Resta - not exempted, always shows the level
  disk.level = 1;
  assert.equal(techDiskDescription(disk), "Resta Lv.1");
});

test("maxToolStackSize matches newserv's DEFAULT_TOOL_LIMITS_V3_V4", () => {
  assert.equal(maxToolStackSize(0x00), 10); // Monomate family
  assert.equal(maxToolStackSize(0x02), 1); // tech disks don't stack
  assert.equal(maxToolStackSize(0x09), 1); // Scape Doll
  assert.equal(maxToolStackSize(0x10), 99); // Photon Drop
  assert.equal(maxToolStackSize(0x11), 1); // last table entry
  assert.equal(maxToolStackSize(0x50), 1); // beyond the table clamps to the last entry
});

test("Trimate: tool stack count decodes correctly", () => {
  const b = bytesFromHex("03000200000a000000000000");
  const t = new ToolDetailsView(b, 0);
  assert.equal(t.stackCount, 10);
});

test("tool stack count round-trips", () => {
  const b = new Uint8Array(20);
  const t = new ToolDetailsView(b, 0);
  t.stackCount = 7;
  assert.equal(t.stackCount, 7);
});

test("isSRankWeaponType matches known boundaries", () => {
  assert.equal(isSRankWeaponType(0x00, 0x7c), true); // TWIN
  assert.equal(isSRankWeaponType(0x00, 0x6f), false); // just below the first range
  assert.equal(isSRankWeaponType(0x00, 0x89), false); // just above the first range
  assert.equal(isSRankWeaponType(0x00, 0xa5), true); // inside the second range
  assert.equal(isSRankWeaponType(0x00, 0xa4), false); // just below the second range
  assert.equal(isSRankWeaponType(0x00, 0xaa), false); // just above the second range
  assert.equal(isSRankWeaponType(0x00, 0x02), false); // DRAGON SLAYER - not S-rank
  assert.equal(isSRankWeaponType(0x01, 0x7c), false); // right type byte, wrong category
});

// The item-names.json data ships one row per S-rank special-ability ID (17,
// matching S_RANK_SPECIAL_NAMES.length) for every S-rank weapon family, all
// sharing the same base name (e.g. 17 rows all named "TWIN") - the item
// picker (web/itemEditor.js) has to deduplicate these or the same weapon
// name shows up repeated many times in the list. This locks in the
// assumption that fix depends on: that the raw data really does have
// exactly that shape, so a future data-file update doesn't silently break it.
test("item-names.json has one row per S-rank special ID for each S-rank weapon family", () => {
  const names = JSON.parse(readFileSync(new URL("../web/data/item-names.json", import.meta.url)));
  const familyCounts = new Map();
  for (const hex of Object.keys(names)) {
    const category = parseInt(hex.slice(0, 2), 16);
    const type = parseInt(hex.slice(2, 4), 16);
    if (!isSRankWeaponType(category, type)) continue;
    const family = hex.slice(0, 4);
    familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1);
  }
  assert.ok(familyCounts.size > 0, "expected at least one S-rank weapon family in the data");
  for (const [family, count] of familyCounts) {
    assert.equal(count, 17, `family ${family} has ${count} rows, expected 17`);
  }
  // TWIN specifically, since it's the one verified against a real save.
  assert.equal(familyCounts.get("007C"), 17);
});

test("a kill count sits in the third percentage slot and survives editing the other two", () => {
  const bytes = bytesFromHex("003300000000011403" + "1eb039" + "0000000000000000");
  const w = new WeaponDetailsView(bytes, 0);
  assert.equal(w.killCount, 12345);
  assert.deepEqual(w.percentages, { native: 20, aBeast: 0, machine: 30, dark: 0, hit: 0 });
  const before = bytes.slice();
  w.setPercentages(w.percentages);
  assert.deepEqual(bytes, before);
  assert.throws(() => w.setPercentages({ native: 1, dark: 1, hit: 1 }), /counts kills can only have up to 2/);

  w.killCount = 99999;
  assert.equal(w.killCount, 32767);
  w.killCount = 0;
  assert.equal(w.killCount, 0, "still counting, from zero");
});

test("weapons that don't count kills say so", () => {
  assert.equal(new WeaponDetailsView(bytesFromHex("00020722000002190437030f0000000000000000"), 0).killCount, null);
  // An S-rank's custom name can use the same bit.
  const sRank = new WeaponDetailsView(bytesFromHex("007c00fa0000028500008e800000000000000000"), 0);
  assert.equal(sRank.killCount, null);
});

test("gift wrapping is found on every kind of item that can have it, and comes off with its box color", () => {
  for (const [wrapped, plain] of [
    ["00010005ca03", "000100058a00"], // untekked weapon stays untekked
    ["010100004504", "010100000004"], // armor keeps its slots
    ["010300004200", "010300000000"], // unit
    ["030900430000", "030900000000"], // unstackable tool
  ]) {
    const b = bytesFromHex(wrapped);
    const item = new ItemDataView(b, 0);
    assert.equal(item.isWrapped, true, wrapped);
    item.isWrapped = false;
    assert.deepEqual(b, bytesFromHex(plain), wrapped);
    item.isWrapped = true;
    assert.equal(item.isWrapped, true);
  }
  assert.equal(new ItemDataView(bytesFromHex("030000400001"), 0).canBeWrapped, false, "stackable tools can't be wrapped");
});

test("editing a wrapped mag's photon blasts leaves it wrapped", () => {
  const b = bytesFromHex("020105" + "00".repeat(15) + "4100");
  const item = new ItemDataView(b, 0);
  const mag = new MagStatsView(b, 0);
  assert.equal(item.isWrapped, true);
  mag.setPhotonBlasts(2, 3, null);
  assert.deepEqual(mag.photonBlasts, [2, 3, null]);
  assert.equal(item.isWrapped, true);
});

test("setting the same percentages back changes nothing, whatever order the game had them in", () => {
  // Real drops: out of order, and with leftovers in unused slots.
  for (const hex of ["0009040a0d00031e01230523", "00060003100000fb00fb00fb", "000101040000000004050000"]) {
    const b = bytesFromHex(hex);
    const w = new WeaponDetailsView(b, 0);
    w.setPercentages(w.percentages);
    assert.deepEqual(b, bytesFromHex(hex));
  }
});

test("S-rank names keep the game's marker letter and high bits", () => {
  const b = new Uint8Array(20);
  b[1] = 0x70;
  const w = new WeaponDetailsView(b, 0);
  w.customName = "ABC";
  assert.deepEqual([...b.subarray(6, 12)], [0x84, 0x22, 0x8c, 0x00, 0x80, 0x00]);
  b[6] = 0x88 | (b[6] & 3); // marker "B"
  w.customName = "ZBC";
  assert.equal(b[6] & 0xfc, 0x88);
  assert.equal(w.customName, "ZBC");
});
