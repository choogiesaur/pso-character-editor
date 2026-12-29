import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findPsoSaves, replaceSaveOnCard } from "../../src/gcCardSaves.js";
import { GciDataType } from "../../src/gci.js";
import { seedFromSystemFile, openGciCharacterFile, saveGciCharacterFile } from "../../src/gcSaveEditor.js";
import { buildCardImage } from "./buildCardImage.js";

const load = (name) => new Uint8Array(readFileSync(new URL(name, import.meta.url)));
const SYS = load("gc-system-fixture.gci");
const CHAR = load("gc-character-fixture.gci");
const EP3_SYS = load("ep3/ep3-system-fixture.gci");
const EP3_CHAR = load("ep3/ep3-character-fixture.gci");

test("pairs each character file with its own system file on a mixed card", () => {
  const { saves, unreadable } = findPsoSaves(buildCardImage([EP3_SYS, CHAR, SYS, EP3_CHAR]));
  assert.deepEqual(unreadable, []);
  assert.deepEqual(
    saves.map(({ dataType, filename, seed }) => ({ dataType, filename, seed })),
    [
      { dataType: GciDataType.CHARACTER, filename: "PSO_CHARACTER", seed: seedFromSystemFile(SYS) },
      { dataType: GciDataType.EP3_CHARACTER, filename: "PSO3_CHARACTER", seed: seedFromSystemFile(EP3_SYS) },
    ]
  );
});

test("reports no seed when the card has no system file that fits", () => {
  assert.equal(findPsoSaves(buildCardImage([CHAR])).saves[0].seed, null);
  assert.equal(findPsoSaves(buildCardImage([EP3_SYS, CHAR])).saves[0].seed, null);
});

test("a card without PSO saves yields none", () => {
  assert.deepEqual(findPsoSaves(buildCardImage([])), { saves: [], unreadable: [] });
});

test("an edit written back to the card survives a rescan, leaving other files alone", () => {
  const image = buildCardImage([SYS, CHAR, EP3_SYS, EP3_CHAR]);
  const original = image.slice();
  const [save] = findPsoSaves(image).saves;
  const opened = openGciCharacterFile(save.bytes, save.seed);
  const slot = opened.characterFile.characters.findIndex((c) => !c.isEmpty);
  opened.characterFile.characters[slot].meseta = 123456;

  const edited = replaceSaveOnCard(image, save, saveGciCharacterFile(opened));

  assert.deepEqual(image, original, "the source image must not be modified");
  const [after, ep3] = findPsoSaves(edited).saves;
  const reopened = openGciCharacterFile(after.bytes, after.seed);
  assert.equal(reopened.characterFile.characters[slot].meseta, 123456);
  assert.ok(reopened.gci.checksumCorrect);
  assert.ok(Buffer.from(ep3.bytes.subarray(0x40)).equals(EP3_CHAR.subarray(0x40)));
});
