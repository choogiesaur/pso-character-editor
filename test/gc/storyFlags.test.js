import { test } from "node:test";
import assert from "node:assert/strict";
import { BufferView } from "../../src/binary.js";
import {
  AREAS, NUM_STORY_FLAGS, QUESTS, StoryFlagsView,
  describeStoryFlag, highestDifficulty, isQuestAvailable, missingForQuest, setHighestDifficulty, unlockQuest,
} from "../../src/storyFlags.js";

const blank = () => {
  const bytes = new Uint8Array(0x202);
  return { bytes, flags: new StoryFlagsView(new BufferView(bytes.buffer), 1) };
};
const setFlags = (flags, d) => Array.from({ length: NUM_STORY_FLAGS }, (_, f) => f).filter((f) => flags.get(d, f));
const questNumber = (n) => QUESTS.find((q) => q.number === n);

test("flags use the game's bit order and stay inside their difficulty", () => {
  const { bytes, flags } = blank();
  flags.set(0, 0, true);
  flags.set(0, 7, true);
  flags.set(1, 0x17, true);
  flags.set(3, 0x3ff, true);
  assert.deepEqual([bytes[1], bytes[1 + 0x80 + 2], bytes[0x200]], [0x81, 0x01, 0x01]);
  assert.equal(bytes.filter(Boolean).length, 3);
  flags.set(0, 7, false);
  assert.equal(bytes[1], 0x80);
  assert.throws(() => flags.get(0, 0x400), RangeError);
  assert.throws(() => flags.set(4, 0, true), RangeError);
});

test("difficulties unlock through the final bosses", () => {
  const { flags } = blank();
  assert.equal(highestDifficulty(flags), 0);
  setHighestDifficulty(flags, 3);
  assert.equal(highestDifficulty(flags), 3);
  assert.deepEqual([0, 1, 2, 3].map((d) => setFlags(flags, d)), [[0x35], [0x37], [0x37], []]);
  flags.set(1, 0x57, true);
  setHighestDifficulty(flags, 1);
  assert.deepEqual([0, 1, 2].map((d) => setFlags(flags, d)), [[0x35], [], []]);
  // Already unlocked by Olga Flow: nothing to add.
  const olga = blank().flags;
  olga.set(0, 0x57, true);
  setHighestDifficulty(olga, 1);
  assert.deepEqual(setFlags(olga, 0), [0x57]);
});

test("unlocking any quest makes the game offer it, along with everything it needed", () => {
  for (const q of QUESTS) {
    const { flags } = blank();
    unlockQuest(flags, 2, q);
    assert.ok(isQuestAvailable(flags, 2, q), q.name);
    assert.ok(!flags.get(2, q.clearedFlag), q.name);
    for (const other of QUESTS) {
      if (flags.get(2, other.clearedFlag)) assert.ok(isQuestAvailable(flags, 2, other), `${q.name} needs ${other.name}`);
    }
    assert.deepEqual(setFlags(flags, 1), []);
  }
});

test("Episode 1 availability ignores the saved flag, which the game overwrites", () => {
  const { flags } = blank();
  const sorrow = questNumber(8);
  flags.set(0, sorrow.availableFlag, true);
  assert.equal(isQuestAvailable(flags, 0, sorrow), false);
  assert.deepEqual(missingForQuest(flags, 0, sorrow), ["Native Research cleared"]);
  assert.deepEqual(missingForQuest(flags, 0, questNumber(23)), ["Secret Delivery cleared", "Ruins unlocked"]);
  flags.set(0, questNumber(28).availableFlag, true);
  assert.equal(isQuestAvailable(flags, 0, questNumber(28)), true);
});

test("every flag has a description, and quest and area flags are named", () => {
  for (let f = 0; f < NUM_STORY_FLAGS; f++) assert.ok(describeStoryFlag(f).text);
  assert.equal(describeStoryFlag(0x65).text, "Quest cleared: Magnitude of Metal");
  assert.equal(describeStoryFlag(0xc9).text, "Used by Dr. Osto's Research, Unsealed Door");
  assert.equal(describeStoryFlag(0x3f0).kind, "unknown");
  for (const a of AREAS) for (const f of [a.offline, a.online]) assert.equal(describeStoryFlag(f).kind, "named");
});
