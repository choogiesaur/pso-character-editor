import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LEVEL_STATS, adjustStatsForLevel, expectedStats } from "../src/levelStats.js";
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

test("a level change follows the class and keeps material bonuses", () => {
  const c = characters()[0];
  adjustStatsForLevel(TABLE, c, 99);
  const base = atLevel(4, 99);
  assert.deepEqual(c.disp.stats.toJSON(), { ...base, atp: base.atp + 50, dfp: base.dfp + 40, lck: 14 });
});

test("changing level and back restores the original stats, even through a cap", () => {
  const c = characters()[0];
  c.inventory.setMaterial("power", 250);
  c.disp.stats.atp += 450 + 7; // 225 more materials, plus a hand edit of 7
  const before = c.disp.stats.toJSON();
  const start = c.level;

  adjustStatsForLevel(TABLE, c, 199);
  c.level = 199;
  assert.equal(c.disp.stats.atp, Math.min(TABLE.max[4][0], TABLE.levels[4][199][0] + 500) + 7);
  adjustStatsForLevel(TABLE, c, start);
  assert.deepEqual(c.disp.stats.toJSON(), before);
});

test("leaves stats alone for an unknown class", () => {
  const c = characters()[0];
  const before = c.disp.stats.toJSON();
  c.disp.visual.charClass = 12;
  adjustStatsForLevel(TABLE, c, 99);
  assert.deepEqual(c.disp.stats.toJSON(), before);
});
