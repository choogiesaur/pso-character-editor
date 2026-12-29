import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { seedFromSystemFile, openGciCharacterFile } from "../../src/gcSaveEditor.js";

const load = (name) => new Uint8Array(readFileSync(new URL(name, import.meta.url)));
const seed = seedFromSystemFile(load("gc-system-fixture.gci"));
const characters = () => openGciCharacterFile(load("gc-character-fixture.gci"), seed).characterFile.characters;

test("changing class sets the class flags that real characters of that class have", () => {
  const real = characters();
  for (const { disp } of real) {
    const { visual } = characters()[0].disp;
    visual.changeClass(disp.visual.charClass);
    assert.equal(visual.classFlags, disp.visual.classFlags, disp.visual.charClassName);
  }
});

test("changing class drops only the appearance options the new class doesn't have", () => {
  const { visual } = characters()[3].disp; // HUmar
  Object.assign(visual, { costume: 7, skin: 3, face: 4, head: 0, hair: 9 });
  const look = () => [visual.costume, visual.skin, visual.face, visual.head, visual.hair];
  visual.changeClass(3); // RAmar
  assert.deepEqual(look(), [7, 3, 4, 0, 9]);
  visual.changeClass(2); // HUcast
  assert.deepEqual(look(), [0, 3, 0, 0, 0]);
});

test("messages are written the way the game does, with a language mark and a terminator", () => {
  const c = characters()[0];
  const at = 0x246c; // auto reply, 0xac bytes
  const raw = () => c.buf.bytes_(c.o + at, 0xac);
  c.autoReply = "HI";
  assert.deepEqual([...raw().subarray(0, 5)], [0x09, 0x45, 0x48, 0x49, 0]);
  assert.equal(c.autoReply.text, "HI");
  c.autoReply = "x".repeat(0xac);
  assert.equal(raw()[0xab], 0);
  c.autoReply = "";
  assert.ok(raw().every((b) => b === 0));
});
