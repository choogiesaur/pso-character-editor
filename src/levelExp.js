// Level <-> experience conversion. `table[level]` is the cumulative
// experience required to reach a given stored (0-indexed) level - i.e.
// table[0] = 0 (in-game "Level 1"), table[199] = the amount needed for the
// level cap ("Level 200"). This mirrors newserv's LevelTable::advance_to_level
// (src/LevelTable.cc), which assigns `stats.experience` directly from the
// table rather than accumulating deltas.
//
// IMPORTANT PROVENANCE NOTE: this table was extracted from the Blue Burst
// level table (system/blueburst/PlyLevelTbl.prs in the newserv checkout this
// was developed against) via newserv's own PRS decompressor, since no
// GC-specific level table ships in that checkout (it's proprietary game data
// pulled from a real disc image, not redistributed). All 12 character
// classes have byte-identical experience columns in that file, meaning the
// experience curve is class-independent - strong evidence it's a fixed game
// constant rather than something that would differ by version, but this has
// NOT been independently confirmed against GC's own table.
export const LEVEL_CAP = 200;

export function experienceForLevel(table, level) {
  const clamped = Math.max(0, Math.min(level, table.length - 1));
  return table[clamped];
}

// Returns the highest stored level whose experience requirement is <= the
// given amount (i.e. what level the game would consider you at).
export function levelForExperience(table, experience) {
  let level = 0;
  for (let i = 0; i < table.length; i++) {
    if (table[i] <= experience) {
      level = i;
    } else {
      break;
    }
  }
  return level;
}
