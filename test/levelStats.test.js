import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LEVEL_STATS, applyExpectedStats, expectedStats } from "../src/levelStats.js";
import { seedFromSystemFile, openGciCharacterFile } from "../src/gcSaveEditor.js";

const read = (path) => readFileSync(new URL(path, import.meta.url));
const TABLE = JSON.parse(read("../web/data/level-stats-gc.json"));
const characters = () => {
  const seed = seedFromSystemFile(new Uint8Array(read("gc/gc-system-fixture.gci")));
  return openGciCharacterFile(new Uint8Array(read("gc/gc-character-fixture.gci")), seed).characterFile.characters;
};
const atLevel = (charClass, level) => Object.fromEntries(LEVEL_STATS.map((s, i) => [s, TABLE.levels[charClass][level][i]]));

test("the table covers every class and level", () => {
  assert.equal(TABLE.levels.length, 12);
  assert.equal(TABLE.max.length, 12);
  for (const levels of TABLE.levels) assert.equal(levels.length, 200);
});

test("predicts a real character's saved stats exactly", () => {
  const c = characters()[0]; // RAcast, level 54, with materials and equipment
  assert.deepEqual(expectedStats(TABLE, c, c.level), c.disp.stats.toJSON());
});

test("applies the class's stats for the level, plus materials", () => {
  const c = characters()[0];
  c.level = 99;
  applyExpectedStats(TABLE, c);
  const base = atLevel(4, 99);
  assert.deepEqual(c.disp.stats.toJSON(), { ...base, atp: base.atp + 50, dfp: base.dfp + 40, lck: 14 });
});

test("stats that don't match the level or class are replaced, not carried along", () => {
  const c = characters()[0];
  // Level 200 stats left on a level 1 character of another class.
  c.level = 199;
  applyExpectedStats(TABLE, c);
  c.level = 0;
  c.disp.visual.charClass = 9;
  c.level = 199;
  applyExpectedStats(TABLE, c);
  assert.equal(c.disp.stats.ata, TABLE.levels[9][199][5]);
  assert.equal(c.disp.stats.mst, 0);
});

test("stops at the class maximum", () => {
  const c = characters()[0];
  c.level = 199;
  c.inventory.setMaterial("power", 255);
  c.inventory.setMaterial("luck", 255);
  applyExpectedStats(TABLE, c);
  LEVEL_STATS.forEach((stat, i) => assert.ok(c.disp.stats[stat] <= TABLE.max[4][i], stat));
  assert.equal(c.disp.stats.lck, TABLE.max[4][6]);
});

test("leaves stats alone for an unknown class", () => {
  const c = characters()[0];
  const before = c.disp.stats.toJSON();
  c.disp.visual.charClass = 12;
  applyExpectedStats(TABLE, c);
  assert.deepEqual(c.disp.stats.toJSON(), before);
});
