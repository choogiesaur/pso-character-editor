import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { seedFromSystemFile, openGciCharacterFile, saveGciCharacterFile } from "../../src/gcSaveEditor.js";

const load = (name) => new Uint8Array(readFileSync(new URL(name, import.meta.url)));
const seed = seedFromSystemFile(load("gc-system-fixture.gci"));
const open = (bytes = load("gc-character-fixture.gci")) => openGciCharacterFile(bytes, seed);
const ALL = ["hp", "tp", "power", "mind", "evade", "def", "luck"];
const materials = (c) => Object.fromEntries(ALL.map((m) => [m, c.inventory.material(m)]));

test("reads material counts that agree with the character's stats", () => {
  const c = open().characterFile.characters[0];
  assert.deepEqual(materials(c), { hp: 3, tp: 0, power: 25, mind: 0, evade: 0, def: 20, luck: 2 });
  // Base LCK is 10 and each luck material gives 2.
  assert.equal(c.disp.stats.lck, 10 + 2 * c.inventory.material("luck"));
});

test("reads technique levels above 15", () => {
  const c = open().characterFile.characters[1];
  assert.equal(c.techniqueLevel(0), 29);
  assert.equal(c.techniqueLevel(8), 30);
  assert.equal(c.techniqueLevel(14), 1); // Ryuker
  const android = open().characterFile.characters[0];
  assert.equal(android.techniqueLevel(0), 0);
});

test("material and technique edits survive a save, alongside inventory changes", () => {
  const opened = open();
  const c = opened.characterFile.characters[2]; // only 2 items, so every edited byte is in an empty slot
  ALL.forEach((m, i) => c.inventory.setMaterial(m, i + 1));
  c.setTechniqueLevel(0, 30);
  c.setTechniqueLevel(18, 16);
  c.inventory.slot(0).clear();
  c.inventory.compact();

  const back = open(saveGciCharacterFile(opened)).characterFile.characters[2];
  assert.deepEqual(materials(back), { hp: 1, tp: 2, power: 3, mind: 4, evade: 5, def: 6, luck: 7 });
  assert.equal(back.techniqueLevel(0), 30);
  assert.equal(back.techniqueLevel(18), 16);
  assert.equal(back.inventory.numItems, 1);
});

test("setMaterialAndStat moves the matching stat by 2 per material", () => {
  const c = open().characterFile.characters[0];
  const { atp, hp } = c.disp.stats.toJSON();
  c.setMaterialAndStat("power", 30);
  assert.equal(c.disp.stats.atp, atp + 10);
  c.setMaterialAndStat("power", 25);
  assert.equal(c.disp.stats.atp, atp);
  c.setMaterialAndStat("hp", 50);
  assert.equal(c.disp.stats.hp, hp);
});
