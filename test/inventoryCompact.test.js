import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GciFile, GciSystemFile, decryptGciCharacterData } from "../src/gci.js";
import { GcCharacterFileView } from "../src/gcCharacter.js";

const FIXTURES = "test";

function loadFixture(name) {
  return new Uint8Array(readFileSync(`${FIXTURES}/${name}`));
}

function realCharacter() {
  const sysBytes = loadFixture("REDACTED_SYSTEM_00.gci");
  const seed = new GciSystemFile(new GciFile(sysBytes).dataSection).round1Seed;
  const charBytes = loadFixture("REDACTED_CHARACTER_00.gci");
  const gci = new GciFile(charBytes);
  const decrypted = decryptGciCharacterData(gci.dataSection, seed);
  const file = new GcCharacterFileView(decrypted);
  return file.characters.find((c) => !c.isEmpty);
}

test("InventoryView.compact() is a no-op on already-packed real inventory data", () => {
  const c = realCharacter();
  const before = c.inventory.toJSON();
  c.inventory.compact();
  const after = c.inventory.toJSON();
  assert.deepEqual(after, before);
});

test("BankView.compact() is a no-op on already-packed real bank data", () => {
  const c = realCharacter();
  const before = c.bank.toJSON();
  c.bank.compact();
  const after = c.bank.toJSON();
  assert.deepEqual(after, before);
});

test("InventoryView.compact() packs a scattered present item to the front", () => {
  const c = realCharacter();
  // Clear the whole inventory, then fill only slot 5 with a real item.
  for (const slot of c.inventory.items) slot.clear();
  c.inventory.slot(5).data.setItemByPrimaryIdentifier("030000"); // Monomate
  c.inventory.slot(5).present = true;
  c.inventory.numItems = 6; // simulate a stale/leftover count, compact should recompute it

  c.inventory.compact();

  assert.equal(c.inventory.numItems, 1);
  const slot0 = c.inventory.slot(0);
  assert.equal(slot0.present, true);
  assert.equal(slot0.data.primaryIdentifierHex, "030000");
  // Everything else should be clean.
  for (let i = 1; i < 30; i++) {
    assert.equal(c.inventory.slot(i).present, false, `slot ${i} should be empty after compaction`);
  }
});

test("InventoryView.compact() preserves relative order of multiple scattered items", () => {
  const c = realCharacter();
  for (const slot of c.inventory.items) slot.clear();
  c.inventory.slot(10).data.setItemByPrimaryIdentifier("030002"); // Trimate
  c.inventory.slot(10).present = true;
  c.inventory.slot(3).data.setItemByPrimaryIdentifier("030000"); // Monomate
  c.inventory.slot(3).present = true;

  c.inventory.compact();

  assert.equal(c.inventory.numItems, 2);
  // slot 3 (Monomate) was encountered before slot 10 (Trimate) in index order.
  assert.equal(c.inventory.slot(0).data.primaryIdentifierHex, "030000");
  assert.equal(c.inventory.slot(1).data.primaryIdentifierHex, "030002");
});

test("InventoryItemSlotView.clear() zeroes the whole slot, not just the item", () => {
  const c = realCharacter();
  const slot = c.inventory.slot(0);
  slot.data.setItemByPrimaryIdentifier("030000");
  slot.present = true;
  slot.equipped = true;
  slot.clear();
  assert.equal(slot.present, false);
  assert.equal(slot.equipped, false);
  assert.equal(slot.data.data1Hex, "000000000000000000000000");
});

test("BankItemSlotView.clear() zeroes the whole slot", () => {
  const c = realCharacter();
  const slot = c.bank.slot(0);
  slot.data.setItemByPrimaryIdentifier("030000");
  slot.present = true;
  slot.amount = 5;
  slot.clear();
  assert.equal(slot.present, false);
  assert.equal(slot.amount, 0);
  assert.equal(slot.data.data1Hex, "000000000000000000000000");
});
