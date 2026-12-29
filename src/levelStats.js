// Works out a GameCube character's saved stats from class, level and materials.
//
// The game saves each stat as the class's base for that level plus 2 per
// material used, up to a per-class maximum. Equipment isn't included, and HP
// leaves out HP materials. Checked against real saves: see
// test/levelStats.test.js.
//
// `table` is web/data/level-stats-gc.json:
//   levels[charClass][level]  base stats at a stored (0-indexed) level
//   max[charClass]            highest value the game allows
// both in LEVEL_STATS order.

import { MATERIAL_STATS, STAT_PER_MATERIAL } from "./gcCharacter.js";

export const LEVEL_STATS = ["atp", "mst", "evp", "hp", "dfp", "ata", "lck"];

// The stats the game itself would save for this character at `level`, or null
// for an unknown class.
export function expectedStats(table, character, level) {
  const charClass = character.disp.visual.charClass;
  const base = table.levels[charClass]?.[level];
  if (!base) return null;
  const stats = Object.fromEntries(LEVEL_STATS.map((stat, i) => [stat, base[i]]));
  for (const [material, stat] of Object.entries(MATERIAL_STATS)) {
    stats[stat] += character.inventory.material(material) * STAT_PER_MATERIAL;
  }
  LEVEL_STATS.forEach((stat, i) => (stats[stat] = Math.min(stats[stat], table.max[charClass][i])));
  return stats;
}

// Sets the character's stats to exactly that, for its current class and level.
// This replaces hand-edited stats on purpose: carrying differences forward
// instead would compound whenever the stats didn't match the level to begin
// with, such as after a class change.
export function applyExpectedStats(table, character) {
  const stats = expectedStats(table, character, character.level);
  if (stats) Object.assign(character.disp.stats, stats);
}
