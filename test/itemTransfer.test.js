import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ExportGame } from "../src/exportFile.js";
import { exportCharacter } from "../src/characterSlot.js";
import { exportBank, exportInventory, importBank, importInventory, readBankFile, readInventoryFile } from "../src/itemTransfer.js";
import { seedFromSystemFile, openGciCharacterFile, saveGciCharacterFile } from "../src/gcSaveEditor.js";
import { DcCharacterView } from "../src/dcCharacter.js";
import { VmsFile } from "../src/vms.js";
import { recoverDcEncryption } from "../src/dcSeedRecovery.js";
import { decryptFixedSizeSection } from "../src/encryption.js";

const { EP12, DC } = ExportGame;
const load = (path) => new Uint8Array(readFileSync(new URL(path, import.meta.url)));
const seed = seedFromSystemFile(load("gc/gc-system-fixture.gci"));
const open = (bytes = load("gc/gc-character-fixture.gci")) => openGciCharacterFile(bytes, seed);
const openDc = () => {
  const { dataSection } = new VmsFile(load("dc/dc-character-fixture.vms"));
  const { round1Seed, shuffleTables } = recoverDcEncryption(dataSection);
  return new DcCharacterView(decryptFixedSizeSection(dataSection, round1Seed, false, { shuffleTables }));
};
const itemList = (inventory) => inventory.items.filter((s) => s.present).map((s) => s.data.toJSON());
const extension = (c) => c.inventory.items.map((s) => [s.extensionData1, s.extensionData2]);

test("an inventory import replaces the items and nothing else", () => {
  const opened = open();
  const [source, target] = opened.characterFile.characters; // RAcast, FOnewearl
  const before = target.toJSON();
  const ext = extension(target);
  importInventory(EP12, target, exportInventory(EP12, source));

  const after = open(saveGciCharacterFile(opened)).characterFile.characters[1];
  assert.deepEqual(itemList(after.inventory).map((i) => i.primaryIdentifier), itemList(source.inventory).map((i) => i.primaryIdentifier));
  assert.equal(after.inventory.numItems, source.inventory.numItems);
  assert.deepEqual(extension(after), ext, "materials and technique levels must stay with the character");
  const { inventory: a, ...restAfter } = after.toJSON();
  const { inventory: b, ...restBefore } = before;
  assert.deepEqual(restAfter, restBefore);
});

test("items stay equipped for the same class and arrive unequipped for another", () => {
  const equipped = (c) => c.inventory.items.filter((s) => s.present && s.equipped).length;
  const file = exportInventory(EP12, open().characterFile.characters[0]);
  const same = open().characterFile.characters[0];
  const original = same.inventory.toJSON();
  importInventory(EP12, same, file);
  assert.deepEqual(same.inventory.toJSON(), original);
  assert.ok(equipped(same) > 0);

  const other = open().characterFile.characters[1];
  importInventory(EP12, other, file);
  assert.equal(equipped(other), 0);
  for (const s of other.inventory.items.filter((s) => s.data.category === 1 && s.data.type === 3)) {
    assert.equal(s.data.buf.u8(s.data.o + 4), 0, "unit slot index");
  }
});

test("a bank moves whole, meseta included, and leaves the rest alone", () => {
  const opened = open();
  const [source, target] = opened.characterFile.characters;
  const before = target.toJSON();
  importBank(EP12, target, exportBank(EP12, source));
  const { bank, ...rest } = open(saveGciCharacterFile(opened)).characterFile.characters[1].toJSON();
  assert.deepEqual(bank, source.bank.toJSON());
  const { bank: _, ...restBefore } = before;
  assert.deepEqual(rest, restBefore);
});

test("exporting packs gaps left by the editor without changing the open character", () => {
  const c = open().characterFile.characters[0];
  const [inv, bank] = [c.inventory.numItems, c.bank.numItems];
  c.inventory.slot(0).clear();
  c.bank.slot(0).clear();
  const before = c.buf.bytes.slice();
  assert.equal(readInventoryFile(EP12, c, exportInventory(EP12, c)).count, inv - 1);
  assert.equal(readBankFile(EP12, c, exportBank(EP12, c)).count, bank - 1);
  assert.deepEqual(c.buf.bytes, before);
});

test("an empty inventory round-trips", () => {
  const [a, b] = open().characterFile.characters;
  a.inventory.items.forEach((s) => s.clear());
  importInventory(EP12, b, exportInventory(EP12, a));
  assert.equal(b.inventory.numItems, 0);
  assert.equal(itemList(b.inventory).length, 0);
});

test("Dreamcast inventories and banks round-trip, but don't mix with GameCube", () => {
  const c = openDc();
  const inventory = exportInventory(DC, c);
  const bank = exportBank(DC, c);
  const before = c.toJSON();
  c.inventory.items.forEach((s) => s.clear());
  c.bank.items.forEach((s) => s.clear());
  importInventory(DC, c, inventory);
  importBank(DC, c, bank);
  assert.deepEqual(c.toJSON(), before);

  const gc = open().characterFile.characters[0];
  assert.throws(() => importInventory(EP12, gc, inventory), /from the Dreamcast version, not Episode I & II/);
  assert.throws(() => importBank(DC, c, exportBank(EP12, gc)), /from Episode I & II, not the Dreamcast version/);
});

test("refuses the wrong kind of file or a damaged one, without touching the character", () => {
  const c = open().characterFile.characters[0];
  const before = c.buf.bytes.slice();
  const damaged = exportInventory(EP12, c);
  damaged[0x20] ^= 1;
  assert.throws(() => importInventory(EP12, c, exportBank(EP12, c)), /this is a bank file, not an inventory file/);
  assert.throws(() => importBank(EP12, c, exportCharacter(EP12, c)), /this is a character file, not a bank file/);
  assert.throws(() => importInventory(EP12, c, damaged), /damaged/);
  assert.throws(() => importBank(EP12, c, new Uint8Array(4)), /isn't a bank file/);
  assert.deepEqual(c.buf.bytes, before);
});
