import { test } from "node:test";
import assert from "node:assert/strict";
import { WeaponDetailsView, ArmorOrShieldDetailsView, UnitDetailsView, ToolDetailsView } from "../src/itemDetails.js";

function bytesFromHex(hex, totalLen = 20) {
  const out = new Uint8Array(totalLen);
  for (let i = 0; i < hex.length / 2; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

// All fixtures below are real items pulled from a user's actual GC save
// (test/REDACTED_CHARACTER_00.gci, character slot 3 "REDACTED_NAME").

test("TWIN: an S-rank weapon decodes its custom name, matching the owning character's own name", () => {
  const b = bytesFromHex("007c00fa000084858e608000");
  const w = new WeaponDetailsView(b, 0);
  assert.equal(w.isSRank, true);
  assert.equal(w.grind, 250);
  assert.equal(w.sRankSpecialId, 0);
  assert.equal(w.sRankSpecialName, null);
  // The owning character is named "REDACTED_NAME" - this is not a coincidence.
  assert.equal(w.customName, "REDACTED");
});

test("DRAGON SLAYER: an ordinary weapon's percentage bonuses decode correctly", () => {
  const b = bytesFromHex("00020722000002190437030f");
  const w = new WeaponDetailsView(b, 0);
  assert.equal(w.isSRank, false);
  assert.equal(w.grind, 34);
  assert.equal(w.isUnidentified, false);
  assert.equal(w.specialId, 0);
  assert.deepEqual(w.percentages, { native: 0, aBeast: 25, machine: 15, dark: 55, hit: 0, killCount: null });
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
  assert.deepEqual(w.percentages, { native: 0, aBeast: 25, machine: 15, dark: 55, hit: 0, killCount: null });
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
  assert.equal(a.isUnidentified, false);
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
  a.isUnidentified = true;
  assert.equal(a.slots, 3);
  assert.equal(a.defenseBonus, -5);
  assert.equal(a.evasionBonus, 20);
  assert.equal(a.isUnidentified, true);
});

test("unit modifier round-trips", () => {
  const b = new Uint8Array(20);
  const u = new UnitDetailsView(b, 0);
  u.modifier = -30;
  assert.equal(u.modifier, -30);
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
