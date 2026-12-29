// A GameCube Episode I & II character's story progress: the 1024 "story flags"
// saved for each difficulty, which decide what is unlocked and cleared.
//
// Sources: what the game's own code does with a flag comes from a decompilation
// of the USA Plus version (QuestStoryFlags, StoryQuestProgress,
// TQuestListOffline, TLevelSelect, TObjCityMainWarp). What the quests and
// dialogue do with one comes from disassembling the scripts on that disc. Names
// marked "(community notes)" come from quest authors' notes instead.

export const DIFFICULTIES = ["Normal", "Hard", "Very Hard", "Ultimate"];
export const NUM_STORY_FLAGS = 0x400;
const BYTES_PER_DIFFICULTY = NUM_STORY_FLAGS / 8;

export class StoryFlagsView {
  constructor(buf, offset) {
    this.buf = buf;
    this.o = offset;
  }
  // Bits run from the top of each byte down.
  _locate(difficulty, flag) {
    if (!(difficulty in DIFFICULTIES)) throw new RangeError("difficulty out of range");
    if (!Number.isInteger(flag) || flag < 0 || flag >= NUM_STORY_FLAGS) throw new RangeError("story flag out of range");
    return { at: this.o + difficulty * BYTES_PER_DIFFICULTY + (flag >> 3), mask: 0x80 >> (flag & 7) };
  }
  get(difficulty, flag) {
    const { at, mask } = this._locate(difficulty, flag);
    return (this.buf.u8(at) & mask) !== 0;
  }
  set(difficulty, flag, on) {
    const { at, mask } = this._locate(difficulty, flag);
    const byte = this.buf.u8(at);
    this.buf.setU8(at, on ? byte | mask : byte & ~mask);
  }
}

// ---------- difficulties ----------

// Beating either final boss on a difficulty unlocks the next one. Normal counts
// Dark Falz's second form, since it has no third there.
const OLGA_FLOW_DEFEATED = 0x57;
const FINAL_BOSS_FLAGS = [[0x35, OLGA_FLOW_DEFEATED], [0x37, OLGA_FLOW_DEFEATED], [0x37, OLGA_FLOW_DEFEATED]];

const finalBossDefeated = (flags, difficulty) => FINAL_BOSS_FLAGS[difficulty].some((f) => flags.get(difficulty, f));

// The game adds up the difficulties whose final boss is beaten, whichever they are.
export function highestDifficulty(flags) {
  return FINAL_BOSS_FLAGS.filter((_, d) => finalBossDefeated(flags, d)).length;
}

export function setHighestDifficulty(flags, highest) {
  FINAL_BOSS_FLAGS.forEach(([darkFalz], d) => {
    if (d >= highest) FINAL_BOSS_FLAGS[d].forEach((f) => flags.set(d, f, false));
    else if (!finalBossDefeated(flags, d)) flags.set(d, darkFalz, true);
  });
}

// ---------- areas ----------

// Choices on the main transporter. One-player games check `offline`, which is
// set by reporting back on Pioneer 2 (or by reaching the Ruins); split-screen
// and online games check `online`, the boss before the area. Forest 1 and VR
// Temple are always open.
export const AREAS = [
  { name: "Caves", episode: 1, offline: 0x18, online: 0x17 },
  { name: "Mines", episode: 1, offline: 0x21, online: 0x20 },
  { name: "Ruins", episode: 1, offline: 0x30, online: 0x2a },
  { name: "VR Spaceship", episode: 2, offline: 0x4d, online: 0x4c },
  { name: "Central Control Area", episode: 2, offline: 0x50, online: 0x4f },
  { name: "Seabed", episode: 2, offline: 0x53, online: 0x52 },
];

export function setAreaUnlocked(flags, difficulty, area, on) {
  flags.set(difficulty, area.offline, on);
  flags.set(difficulty, area.online, on);
}

// ---------- offline quests ----------

const FIRST_THREE = [0x65, 0x67, 0x6b];
// [number, name, available flag, flags the game needs set to make it available].
// The cleared flag follows the available one.
const quest = (number, name, availableFlag, needs = [], clearedFlag = availableFlag + 1) => ({
  number, name, availableFlag, clearedFlag, needs, episode: number > 26 ? 2 : 1,
});
export const QUESTS = [
  quest(1, "Magnitude of Metal", 0x64),
  quest(2, "Claiming a Stake", 0x66),
  quest(3, "The Value of Money", 0x68, [...FIRST_THREE, 0x18]),
  quest(4, "Battle Training", 0x6a),
  quest(5, "Journalistic Pursuit", 0x6c, FIRST_THREE),
  quest(6, "The Fake in Yellow", 0x6e, FIRST_THREE),
  quest(7, "Native Research", 0x70, FIRST_THREE),
  quest(8, "Forest of Sorrow", 0x72, [0x71]),
  quest(9, "Gran Squall", 0x74, FIRST_THREE),
  quest(10, "Addicting Food", 0x76, [...FIRST_THREE, 0x18]),
  quest(11, "The Lost Bride", 0x78, [...FIRST_THREE, 0x18]),
  quest(12, "Waterfall Tears", 0x7a, [0x77, 0x79, 0x7f, 0x85]),
  quest(13, "Black Paper", 0x7c, [0x7b]),
  quest(14, "Secret Delivery", 0x7e, [...FIRST_THREE, 0x18]),
  quest(15, "Soul of a Blacksmith", 0x80, [0x77, 0x79, 0x7f, 0x85]),
  quest(16, "Letter from Lionel", 0x82, [...FIRST_THREE, 0x21]),
  quest(17, "The Grave's Butler", 0x84, [...FIRST_THREE, 0x18]),
  quest(18, "Knowing One's Heart", 0x86, [...FIRST_THREE, 0x21]),
  quest(19, "The Retired Hunter", 0x88, [...FIRST_THREE, 0x30]),
  quest(20, "Dr. Osto's Research", 0x8a, [...FIRST_THREE, 0x21]),
  quest(21, "Unsealed Door", 0x8c, [0x8b, 0x7f, 0x21]),
  quest(22, "Soul of Steel", 0x8e, [0x8d, 0x30, 0x91]),
  quest(23, "Doc's Secret Plan", 0x90, [0x7f, 0x30]),
  quest(24, "Seek my Master", 0x92, [...FIRST_THREE, 0x30]),
  quest(25, "From the Depths", 0x94, [0x8d, 0x30, 0x91]),
  quest(26, "Central Dome Fire Swirl", 0x9f, [0x95]),
  quest(27, "Seat of the Heart", null, [], 0xa1),
  quest(28, "The East Tower", 0xa2, [0xa1]),
  quest(29, "The West Tower", 0xa4, [0xa3]),
];

const questClearedBy = new Map(QUESTS.map((q) => [q.clearedFlag, q]));
const areaOpenedBy = new Map(AREAS.map((a) => [a.offline, a]));

// Opening the Hunter's Guild counter clears Episode 1's available flags and
// works them out again from `needs`, so there the flag itself means nothing.
// Episode 2's stay set once they are.
export function isQuestAvailable(flags, difficulty, q) {
  if (q.needs.every((f) => flags.get(difficulty, f))) return true;
  return q.episode === 2 && flags.get(difficulty, q.availableFlag);
}

export function missingForQuest(flags, difficulty, q) {
  return q.needs
    .filter((f) => !flags.get(difficulty, f))
    .map((f) => (questClearedBy.has(f) ? `${questClearedBy.get(f).name} cleared` : `${areaOpenedBy.get(f).name} unlocked`));
}

// Does what's needed for the game to offer the quest: for Episode 1 that means
// clearing the quests before it and unlocking its area.
export function unlockQuest(flags, difficulty, q) {
  if (isQuestAvailable(flags, difficulty, q)) return;
  if (q.episode === 2) {
    flags.set(difficulty, q.availableFlag, true);
    return;
  }
  for (const f of q.needs) {
    if (flags.get(difficulty, f)) continue;
    if (questClearedBy.has(f)) {
      unlockQuest(flags, difficulty, questClearedBy.get(f));
      flags.set(difficulty, f, true);
    } else {
      setAreaUnlocked(flags, difficulty, areaOpenedBy.get(f), true);
    }
  }
}

// ---------- what each flag means ----------

const NAMES = {
  0x07: "Heard Rico's recording about her mixed emotions, in the Caves",
  0x0b: "Got the mission from Principal Tyrell",
  0x0c: "Briefed by Irene",
  0x0d: "Heard about Pioneer 1's voyage on Pioneer 2",
  0x0e: "Heard why Pioneer 2 stayed in orbit",
  0x0f: "Heard a resident ask for news",
  0x10: "Asked by Irene to find Rico",
  0x11: "Heard any of Rico's recordings",
  0x12: "Heard from someone who misses Rico",
  0x14: "Forest reached",
  0x16: "Dragon met",
  0x17: "Dragon defeated (opens the Caves in split-screen and online)",
  0x18: "Reported the Dragon to the Principal (opens the Caves offline)",
  0x19: "Discussed the Dragon on Pioneer 2",
  0x1e: "Caves reached",
  0x20: "De Rol Le defeated (opens the Mines in split-screen and online)",
  0x21: "Reported De Rol Le to the Principal (opens the Mines offline)",
  0x28: "Mines reached",
  0x29: "Vol Opt met",
  0x2a: "Vol Opt defeated (opens the Ruins in split-screen and online)",
  0x2b: "Heard Rico's recording about the government's decoding, in the Mines",
  0x2c: "Forest monument activated",
  0x2d: "Caves monument activated",
  0x2e: "Mines monument activated",
  0x2f: "Ruins door unsealed",
  0x30: "Ruins reached (opens the Ruins offline)",
  0x32: "Dark Falz first form met",
  0x33: "Dark Falz first form defeated",
  0x34: "Dark Falz second form met",
  0x35: "Dark Falz second form defeated (on Normal, unlocks Hard)",
  0x36: "Dark Falz third form met",
  0x37: "Dark Falz third form defeated (unlocks the next difficulty)",
  0x46: "Gal Da Val gate lock 1 off (the game resets this)",
  0x47: "Gal Da Val gate lock 2 off (the game resets this)",
  0x48: "Gal Da Val gate lock 3 off (the game resets this)",
  0x49: "Gal Da Val main gate unlocked",
  0x4a: "Hunter's exam explained at the Lab",
  0x4b: "VR Temple Beta reached",
  0x4c: "Barba Ray defeated (opens VR Spaceship in split-screen and online)",
  0x4d: "Reported Barba Ray to the Lab (opens VR Spaceship offline)",
  0x4e: "VR Spaceship Beta reached",
  0x4f: "Gol Dragon defeated (opens Central Control Area in split-screen and online)",
  0x50: "Met Elly at the Lab (opens Central Control Area offline)",
  0x51: "Central Control Area reached",
  0x52: "Gal Gryphon defeated (opens the Seabed in split-screen and online)",
  0x53: "Briefed on the Seabed by Elly (opens the Seabed offline)",
  0x54: "Seabed Upper reached",
  0x55: "Seabed Lower reached",
  0x56: "Olga Flow met",
  0x57: "Olga Flow defeated (unlocks the next difficulty)",
  0x5b: "Met Chief Milarose at the Lab",
  0x5c: "Passed the hunter's exam",
  0x5d: "Told about the Seabed by Chief Milarose",
  0x5e: "Discussed Gal Gryphon at the Lab",
  0x5f: "Heard the analysis of Flowen's message from Chief Milarose",
  0x60: "Reported the Seabed facility to Chief Milarose",
  0x61: "Welcomed back by Elly",
  0x62: "Told by Elly that the security locks are off",
  0x63: "Discussed Flowen's message with Elly",
  0x97: "Dark Falz thanks scene ready (the lobby clears this)",
  0x98: "Olga Flow thanks scene ready (the lobby clears this)",
  0x99: "Dark Falz thanks scene shown (the lobby clears this)",
  0x9a: "Olga Flow thanks scene shown (the lobby clears this)",
  0xd9: "Met Sue in Seat of the Heart (community notes); also used by Black Paper",
  0x10e: "Seat of the Heart: Shape of the Heart in progress (community notes)",
  0x10f: "Seat of the Heart: saved with Sue (community notes)",
  0x110: "Seat of the Heart: saved without the Ragol Ring (community notes)",
  0x113: "Seat of the Heart: got the Ragol Ring (community notes)",
  0x191: "Greeted by Elly in the VR field",
  0x197: "VR Temple cleared message heard",
  0x19e: "VR Spaceship cleared message heard",
  0x1ad: "Told about the main gate's security locks",
  0x1ae: "Told that the main gate is unlocked",
  0x1b7: "Congratulated by Elly on beating Gal Gryphon",
  0x1d3: "Elly's Seabed Upper message heard",
  0x1d4: "Elly's Seabed Lower message heard",
  0x1d6: "Congratulated by Chief Milarose on beating Barba Ray",
  0x3fe: "Episode 1 secret ending seen",
};

// Flags read or written by the scripts on the disc.
const FLAGS_USED_BY_AREA = {
  "Forest": [0x11],
  "Caves": [0x7, 0x11],
  "Mines": [0x11, 0x2b],
  "Ruins": [0x11],
  "VR Temple": [0x4b, 0x4c, 0x4d, 0x4f, 0x58, 0x191, 0x192, 0x193, 0x194, 0x195, 0x196, 0x197, 0x1d6],
  "VR Spaceship": [0x4e, 0x4f, 0x59, 0x5c, 0x191, 0x198, 0x199, 0x19a, 0x19b, 0x19c, 0x19d, 0x19e],
  "Gal Da Val Island": [0x46, 0x47, 0x48, 0x49, 0x52, 0x56, 0x5a, 0x1a4, 0x1a5, 0x1a6, 0x1a7, 0x1a8, 0x1a9, 0x1aa, 0x1ab, 0x1ad, 0x1ae, 0x1af, 0x1b0, 0x1b1, 0x1b2, 0x1b3, 0x1b4, 0x1b5, 0x1b6, 0x1b7, 0x1b8],
  "Seabed": [0x54, 0x55, 0x56, 0x1b8, 0x1c2, 0x1c3, 0x1c4, 0x1c5, 0x1c6, 0x1c7, 0x1c8, 0x1c9, 0x1ca, 0x1cb, 0x1cc, 0x1cd, 0x1ce, 0x1cf, 0x1d0, 0x1d1, 0x1d2, 0x1d3, 0x1d4, 0x1d5],
  "the Lab": [0x46, 0x47, 0x48, 0x49, 0x4a, 0x4c, 0x4d, 0x4e, 0x4f, 0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f, 0x60, 0x61, 0x62, 0x63, 0x1a4, 0x1a5, 0x1a6, 0x1a7, 0x1ad, 0x1b7, 0x1c2, 0x1c3, 0x1c4, 0x1c5, 0x1cc, 0x1cd, 0x1d0, 0x1d1, 0x1d5, 0x1d6],
  "Pioneer 2": [0xb, 0xc, 0xd, 0xe, 0xf, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1e, 0x1f, 0x20, 0x21, 0x22, 0x28, 0x29, 0x2a, 0x2b, 0x2c, 0x2d, 0x2e, 0x2f, 0x30],
};
const FLAGS_USED_BY_QUEST = {
  1: [0x65],
  2: [0x67, 0xf1, 0xf3, 0xf6],
  3: [0x69, 0xf1, 0xf2, 0xf6],
  4: [0x6b],
  5: [0x6d],
  6: [0x65, 0x6f, 0x7f, 0x8f, 0x91, 0x96, 0xca, 0xce],
  7: [0x71],
  8: [0x73],
  9: [0x75, 0xe2, 0xf1, 0xf5],
  10: [0x77, 0xfd],
  11: [0x79, 0xf1, 0xf4],
  12: [0x7b, 0xd6, 0xd7, 0xd8, 0xdd, 0xe0, 0xe7, 0xea],
  13: [0x7d, 0xd8, 0xd9, 0xdb, 0xdd, 0xde, 0xe7, 0xe8],
  14: [0x65, 0x7f, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6],
  15: [0x81, 0x10c],
  16: [0x83],
  17: [0x85],
  18: [0x87, 0xde, 0xdf],
  19: [0x73, 0x89, 0x93, 0x95, 0xe0, 0x10d],
  20: [0x8b, 0xc9, 0xd3, 0xd4],
  21: [0x8d, 0x91, 0xc9, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7],
  22: [0x8f, 0x91, 0xdb, 0x187, 0x188],
  23: [0x91],
  24: [0x93, 0xdf, 0xe0, 0xfb],
  25: [0x95, 0xe8, 0xeb],
  26: [0xa0, 0x105, 0x106, 0x107, 0x108, 0x109, 0x10a, 0x10b],
  27: [0x52, 0x87, 0xa1, 0xd9, 0x10e, 0x10f, 0x110, 0x111, 0x112, 0x113],
  28: [0xa3],
  29: [0xa5, 0x112],
};

function describeAll() {
  const users = new Map();
  const addUser = (name, list) => list.forEach((f) => users.set(f, [...(users.get(f) ?? []), name]));
  Object.entries(FLAGS_USED_BY_AREA).forEach(([area, list]) => addUser(`dialogue in ${area}`, list));
  QUESTS.forEach((q) => addUser(q.name, FLAGS_USED_BY_QUEST[q.number] ?? []));

  const described = new Map();
  users.forEach((names, flag) => described.set(flag, { kind: "script", text: `Used by ${names.join(", ")}` }));
  Object.entries(NAMES).forEach(([flag, text]) => described.set(Number(flag), { kind: "named", text }));
  for (const q of QUESTS) {
    described.set(q.clearedFlag, { kind: "named", text: `Quest cleared: ${q.name}` });
    if (q.availableFlag === null) continue;
    const note = q.episode === 1 ? " (worked out again by the Hunter's Guild counter)" : "";
    described.set(q.availableFlag, { kind: "named", text: `Quest available: ${q.name}${note}` });
  }
  return described;
}
const DESCRIPTIONS = describeAll();

// kind: "named" if its meaning is known, "script" if only what uses it is
// known, "unknown" if nothing on the disc was found to use it. Online and
// downloaded quests use some of those.
export function describeStoryFlag(flag) {
  return DESCRIPTIONS.get(flag) ?? { kind: "unknown", text: "No known use in the game's own quests" };
}
