import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ExportGame } from "../../src/exportFile.js";
import { exportCharacter, importCharacter } from "../../src/characterSlot.js";
import { seedFromSystemFile, openGciCharacterFile, saveGciCharacterFile } from "../../src/gcSaveEditor.js";
import { GciFile, decryptGciCharacterData } from "../../src/gci.js";
import { Ep3CharacterFileView } from "../../src/ep3Character.js";

const load = (name) => new Uint8Array(readFileSync(new URL(name, import.meta.url)));
const seed = seedFromSystemFile(load("gc-system-fixture.gci"));
const openEp12 = (bytes = load("gc-character-fixture.gci")) => openGciCharacterFile(bytes, seed);
const openEp3 = () =>
  new Ep3CharacterFileView(
    decryptGciCharacterData(new GciFile(load("ep3/ep3-character-fixture.gci")).dataSection, seedFromSystemFile(load("ep3/ep3-system-fixture.gci")))
  );
const raw = (game, c) => Buffer.from(c.buf.bytes_(c.o, game === ExportGame.EP3 ? 0x39b4 : 0x2798));

test("an Episode I & II character moves to another slot whole, and survives a save", () => {
  const opened = openEp12();
  const [first, second, third, fourth] = opened.characterFile.characters;
  const others = [first, third, fourth].map((c) => raw(ExportGame.EP12, c).toString("hex"));
  importCharacter(ExportGame.EP12, second, exportCharacter(ExportGame.EP12, first));

  const saved = openEp12(saveGciCharacterFile(opened)).characterFile.characters;
  assert.deepEqual(saved[1].toJSON(), saved[0].toJSON());
  assert.equal(saved[1].inventory.material("def"), 20);
  assert.deepEqual([saved[0], saved[2], saved[3]].map((c) => raw(ExportGame.EP12, c).toString("hex")), others);
});

test("an Episode III character fills an empty slot, cards and decks included", () => {
  const file = openEp3();
  assert.ok(file.character(1).isEmpty);
  importCharacter(ExportGame.EP3, file.character(1), exportCharacter(ExportGame.EP3, file.character(0)));
  assert.ok(raw(ExportGame.EP3, file.character(1)).equals(raw(ExportGame.EP3, file.character(0))));
  assert.deepEqual(file.character(1).toJSON(), file.character(0).toJSON());
});

test("exporting packs item gaps in the file without touching the open character", () => {
  const [first, second] = openEp12().characterFile.characters;
  const count = first.inventory.numItems;
  first.inventory.slot(0).clear();
  const before = raw(ExportGame.EP12, first);
  importCharacter(ExportGame.EP12, second, exportCharacter(ExportGame.EP12, first));
  assert.ok(raw(ExportGame.EP12, first).equals(before));
  assert.equal(second.inventory.numItems, count - 1);
  assert.ok(second.inventory.slot(0).present);
});

test("refuses empty slots, and leaves the slot alone when a file is bad", () => {
  const ep3 = openEp3();
  assert.throws(() => exportCharacter(ExportGame.EP3, ep3.character(1)), /empty/);

  const [first] = openEp12().characterFile.characters;
  const before = raw(ExportGame.EP12, first);
  const good = exportCharacter(ExportGame.EP12, first);
  const flipped = good.slice();
  flipped[0x500] ^= 1;
  const newer = good.slice();
  newer[8] = 2;
  for (const [bytes, message] of [
    [exportCharacter(ExportGame.EP3, ep3.character(0)), /from Episode III, not Episode I & II/],
    [flipped, /damaged/],
    [good.slice(0, -1), /damaged/],
    [newer, /newer version/],
    [load("gc-character-fixture.gci"), /isn't a character file/],
    [new Uint8Array(3), /isn't a character file/],
  ]) {
    assert.throws(() => importCharacter(ExportGame.EP12, first, bytes), message);
  }
  assert.ok(raw(ExportGame.EP12, first).equals(before));
});
