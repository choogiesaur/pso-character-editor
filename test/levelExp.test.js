import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { experienceForLevel, levelForExperience } from "../src/levelExp.js";

const table = JSON.parse(readFileSync(new URL("../web/data/exp-table.json", import.meta.url)));

test("table has 200 entries, starts at 0, and is monotonically non-decreasing", () => {
  assert.equal(table.length, 200);
  assert.equal(table[0], 0);
  for (let i = 1; i < table.length; i++) {
    assert.ok(table[i] >= table[i - 1], `table[${i}]=${table[i]} < table[${i - 1}]=${table[i - 1]}`);
  }
});

test("experienceForLevel looks up and clamps", () => {
  assert.equal(experienceForLevel(table, 0), 0);
  assert.equal(experienceForLevel(table, 1), 50);
  assert.equal(experienceForLevel(table, 199), table[199]);
  assert.equal(experienceForLevel(table, -5), table[0]);
  assert.equal(experienceForLevel(table, 500), table[199]);
});

test("levelForExperience is the inverse of experienceForLevel at exact thresholds", () => {
  for (const level of [0, 1, 5, 30, 99, 150, 199]) {
    assert.equal(levelForExperience(table, experienceForLevel(table, level)), level);
  }
});

test("levelForExperience floors between thresholds", () => {
  const exactly50 = table[1];
  assert.equal(levelForExperience(table, exactly50 - 1), 0);
  assert.equal(levelForExperience(table, exactly50), 1);
  assert.equal(levelForExperience(table, exactly50 + 1), 1);
});

test("levelForExperience never exceeds the level cap for huge experience values", () => {
  assert.equal(levelForExperience(table, table[199] + 1_000_000_000), 199);
});
