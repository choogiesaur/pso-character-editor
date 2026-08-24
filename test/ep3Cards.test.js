import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scClassInfo, cardEquipRestriction, scCanEquip, isCollectable, usabilityText } from "../web/ep3Cards.js";

// usability values that govern who a card's effect can target in play
// (Action/Assist cards), not who can equip it - these carry no equip
// restriction at all.
const NON_EQUIP_USABILITY = new Set(["NONE", "SC", "NOT_SC", "FC", "SAME_TEAM", "SAME_TEAM_NOT_SAME_PLAYER"]);

test("scClassInfo reads job/gender/race from every real character class code", () => {
  const cases = [
    ["H HUmar Hunter Human", { job: "HU", gender: "male", race: "human" }],
    ["H HUnewearl Hunter Newman", { job: "HU", gender: "female", race: "newman" }],
    ["D HUcast Hunter Humanoid", { job: "HU", gender: "male", race: "android" }],
    ["D HUcaseal Hunter Humanoid", { job: "HU", gender: "female", race: "android" }],
    ["H RAmar Ranger Human", { job: "RA", gender: "male", race: "human" }],
    ["H RAmarl Ranger Human", { job: "RA", gender: "female", race: "human" }],
    ["D RAcast Ranger Humanoid", { job: "RA", gender: "male", race: "android" }],
    ["D RAcaseal Ranger Humanoid", { job: "RA", gender: "female", race: "android" }],
    ["H FOmar Force Human", { job: "FO", gender: "male", race: "human" }],
    ["D FOmarl Force Human", { job: "FO", gender: "female", race: "human" }],
    ["H FOnewm Force Newman", { job: "FO", gender: "male", race: "newman" }],
    ["D FOnewearl Force Newman", { job: "FO", gender: "female", race: "newman" }],
  ];
  for (const [flavour, expected] of cases) {
    assert.deepEqual(scClassInfo({ flavour }), expected, flavour);
  }
});

test("scClassInfo returns null for missing or unrecognized flavour text", () => {
  assert.equal(scClassInfo({ flavour: "" }), null);
  assert.equal(scClassInfo({}), null);
  assert.equal(scClassInfo({ flavour: "H ???" }), null);
});

test("a rifle can be equipped by a Ranger SC but not a Hunter SC", () => {
  const rifle = { name: "Rifle", usability: "RA_CLASS_SC" };
  const rangerSc = { name: "Kranz", flavour: "H RAmar Ranger Human" };
  const hunterSc = { name: "Orland", flavour: "H HUmar Hunter Human" };
  assert.equal(scCanEquip(rifle, rangerSc), true);
  assert.equal(scCanEquip(rifle, hunterSc), false);
});

test("cards with no equip restriction are always usable, regardless of the SC", () => {
  const anyone = { name: "Sword", usability: "NONE" };
  const hunterSc = { name: "Orland", flavour: "H HUmar Hunter Human" };
  assert.equal(cardEquipRestriction(anyone), null);
  assert.equal(scCanEquip(anyone, hunterSc), true);
});

test("targeting-only usability values (who a card's effect can hit) carry no equip restriction", () => {
  for (const usability of NON_EQUIP_USABILITY) {
    assert.equal(cardEquipRestriction({ usability }), null, usability);
  }
});

test("an unrecognized or missing SC doesn't block an equip-restricted card", () => {
  const rifle = { name: "Rifle", usability: "RA_CLASS_SC" };
  assert.equal(scCanEquip(rifle, { flavour: "" }), true);
  assert.equal(scCanEquip(rifle, undefined), true);
});

test("a compound class-or / gender restriction accepts either matching class but not the wrong gender", () => {
  const card = { name: "Angel Harp", usability: "HUNTER_RA_OR_FO_CLASS_FEMALE_SC" };
  assert.equal(scCanEquip(card, { flavour: "H RAmarl Ranger Human" }), true);
  assert.equal(scCanEquip(card, { flavour: "H FOmarl Force Human" }), true);
  assert.equal(scCanEquip(card, { flavour: "H RAmar Ranger Human" }), false);
  assert.equal(scCanEquip(card, { flavour: "H HUmar Hunter Human" }), false);
});

test("the odd one out (no _CLASS_ in its name) still parses as job+race+gender", () => {
  const card = { name: "Stag Cutlery", usability: "HUNTER_NON_NEWMAN_NON_FORCE_MALE_SC" };
  // Male Hunter, human or android: allowed.
  assert.equal(scCanEquip(card, { flavour: "H HUmar Hunter Human" }), true);
  assert.equal(scCanEquip(card, { flavour: "D HUcast Hunter Humanoid" }), true);
  // Female: rejected regardless of job/race.
  assert.equal(scCanEquip(card, { flavour: "H HUnewearl Hunter Newman" }), false);
  // Force job: rejected even though male.
  assert.equal(scCanEquip(card, { flavour: "H FOmar Force Human" }), false);
  // Newman race: rejected even though male and not Force.
  assert.equal(scCanEquip(card, { flavour: "H FOnewm Force Newman" }), false);
});

// The card table is real game data, not something this project can grow -
// every usability value it actually contains must be covered, or a real
// restriction would silently pass every SC.
test("every usability value in the real card table is a recognized equip rule or a known non-equip value", () => {
  const cards = JSON.parse(readFileSync("web/data/ep3-cards.json", "utf8"));
  const seen = new Set(cards.map((c) => c.usability).filter(Boolean));
  for (const usability of seen) {
    const isEquipRule = cardEquipRestriction({ usability }) !== null;
    const isKnownNonEquip = NON_EQUIP_USABILITY.has(usability);
    assert.ok(isEquipRule || isKnownNonEquip, `unrecognized usability value: ${usability}`);
  }
});

// Every equip-restricted card in the real table must actually resolve a
// job/gender/race for at least the real, obtainable SCs - proves the rules
// aren't silently vacuous against real data. Boss/unused SC-type entries
// (e.g. "Leukon Knight", flavour just "Boss") don't carry the usual
// flavour format and aren't a deck's actual SC card, so they're excluded
// the same way the rest of the app excludes them from anything a player
// could put in a deck.
test("every SC class combination appearing in the real card table parses", () => {
  const cards = JSON.parse(readFileSync("web/data/ep3-cards.json", "utf8"));
  const scs = cards.filter((c) => (c.type === "HUNTERS_SC" || c.type === "ARKZ_SC") && isCollectable(c));
  assert.ok(scs.length > 0);
  for (const sc of scs) {
    assert.ok(scClassInfo(sc), `${sc.name} (#${sc.id}) flavour "${sc.flavour}" didn't parse`);
  }
});

test("usabilityText prefers the equip rule's own text over a targeting label", () => {
  assert.equal(usabilityText({ usability: "RA_CLASS_SC" }), "Ranger-class characters");
});

test("usabilityText covers every non-equip value seen in the real card table", () => {
  const cards = JSON.parse(readFileSync("web/data/ep3-cards.json", "utf8"));
  const seen = new Set(cards.map((c) => c.usability).filter((u) => u && u !== "NONE"));
  for (const usability of seen) {
    if (NON_EQUIP_USABILITY.has(usability) && usability !== "NONE") {
      assert.ok(usabilityText({ usability }), `no display text for ${usability}`);
    }
  }
});

test("usabilityText returns null for NONE or an unset usability", () => {
  assert.equal(usabilityText({ usability: "NONE" }), null);
  assert.equal(usabilityText({}), null);
});
