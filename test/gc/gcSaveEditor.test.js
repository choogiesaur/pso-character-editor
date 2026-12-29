import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { seedFromSystemFile, openGciCharacterFile, saveGciCharacterFile } from "../../src/gcSaveEditor.js";

const load = (name) => new Uint8Array(readFileSync(new URL(name, import.meta.url)));
const seed = seedFromSystemFile(load("gc-system-fixture.gci"));
const open = (bytes = load("gc-character-fixture.gci")) => openGciCharacterFile(bytes, seed);

test("saving without edits leaves the character data exactly as loaded", () => {
  const opened = open();
  const loaded = opened.decryptedData.slice();
  const back = open(saveGciCharacterFile(opened));
  // Outside the characters, only the checksum and the reseed field may differ.
  const chars = (b) => Buffer.from(b.subarray(4, 4 + 7 * 0x2798));
  assert.ok(chars(back.decryptedData).equals(chars(loaded)));
});
