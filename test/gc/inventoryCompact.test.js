import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GciFile, GciSystemFile, decryptGciCharacterData } from "../../src/gci.js";
import { GcCharacterFileView } from "../../src/gcCharacter.js";
import { seedFromSystemFile, openGciCharacterFile, saveGciCharacterFile } from "../../src/gcSaveEditor.js";

const FIXTURES = "test/gc";

function loadFixture(name) {
  return new Uint8Array(readFileSync(`${FIXTURES}/${name}`));
}

// Raw parse with no load-time sanitization, for tests that need to see (or
// deliberately re-introduce) the stale-data condition discardStaleSlotsBeyondCount
// exists to clean up.
function rawCharacterFile() {
  const sysBytes = loadFixture("gc-system-fixture.gci");
  const seed = new GciSystemFile(new GciFile(sysBytes).dataSection).round1Seed;
  const charBytes = loadFixture("gc-character-fixture.gci");
  const gci = new GciFile(charBytes);
  const decrypted = decryptGciCharacterData(gci.dataSection, seed);
  return new GcCharacterFileView(decrypted);
}

function realCharacter() {
  return rawCharacterFile().characters.find((c) => !c.isEmpty);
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

test("InventoryItemSlotView.amount reads a stackable tool's real count and is fixed at 1 for everything else", () => {
  const c = realCharacter();
  const tool = c.inventory.items.find((s) => s.present && s.data.category === 0x03);
  assert.ok(tool, "expected at least one tool in the real inventory fixture");
  assert.equal(tool.amount, tool.data.buf.u8(tool.data.o + 5));
  assert.ok(tool.amount > 1);

  const weapon = c.inventory.items.find((s) => s.present && s.data.category === 0x00);
  assert.ok(weapon, "expected at least one weapon in the real inventory fixture");
  assert.equal(weapon.amount, 1);
});

test("InventoryItemSlotView.amount round-trips for a stackable tool and is a no-op set for non-stackable items", () => {
  const c = realCharacter();
  const slot = c.inventory.slot(0);
  slot.data.setItemByPrimaryIdentifier("030000"); // Monomate, max stack 10
  slot.present = true;
  slot.amount = 7;
  assert.equal(slot.amount, 7);

  slot.data.setItemByPrimaryIdentifier("030200"); // tech disk, max stack 1 - not stackable
  slot.amount = 5; // should be silently ignored, same as newserv's set_tool_item_amount
  assert.equal(slot.amount, 1);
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

test("InventoryView.discardStaleSlotsBeyondCount() clears present flags at/beyond numItems, keeping earlier slots untouched", () => {
  const c = realCharacter();
  for (const slot of c.inventory.items) slot.clear();
  c.inventory.slot(0).data.setItemByPrimaryIdentifier("030000");
  c.inventory.slot(0).present = true;
  c.inventory.numItems = 1;
  // Stale garbage: present beyond the real count, as observed in this
  // project's own fixture (see the real-file regression test below).
  c.inventory.slot(5).data.setItemByPrimaryIdentifier("030002");
  c.inventory.slot(5).present = true;

  c.inventory.discardStaleSlotsBeyondCount();

  assert.equal(c.inventory.slot(0).present, true);
  assert.equal(c.inventory.slot(5).present, false);
  assert.equal(c.inventory.items.filter((s) => s.present).length, 1);
});

test("openGciCharacterFile discards present-flagged slots past numItems at load time (real-world condition, reproduced end to end)", () => {
  // The underlying unit test above proves InventoryView.discardStaleSlotsBeyondCount()
  // works in isolation; this proves openGciCharacterFile actually wires it in at
  // load time, against a full encrypt/decrypt round trip - reproducing the real
  // bug found while testing the app in a browser (a real character in this
  // project's own fixture carried inert leftover item bytes, with present
  // still set, past its inventory's numItems - the real game never reads
  // those slots, every lookup in newserv's PlayerInventoryT is bounded by
  // `x < num_items`, but this editor's present-flag-driven UI would
  // otherwise show them as extra/duplicate items and could even bake them
  // into the save via compact() on download).
  const sysBytes = loadFixture("gc-system-fixture.gci");
  const seed = seedFromSystemFile(sysBytes);
  const charBytes = loadFixture("gc-character-fixture.gci");

  // Load once normally, then deliberately reintroduce the stale condition
  // into slot 3's inventory and re-save, so this test doesn't depend on
  // which (if any) fixture character happens to already carry it.
  const opened = openGciCharacterFile(charBytes, seed);
  const c = opened.characterFile.characters[3];
  c.inventory.slot(c.inventory.numItems).data.setItemByPrimaryIdentifier("030002"); // Trimate
  c.inventory.slot(c.inventory.numItems).present = true;
  const corruptedBytes = saveGciCharacterFile(opened);

  const { characterFile } = openGciCharacterFile(corruptedBytes, seed);
  const loaded = characterFile.characters[3];
  const staleAfterLoad = loaded.inventory.items.filter((s, i) => i >= loaded.inventory.numItems && s.present);
  assert.equal(staleAfterLoad.length, 0);
  assert.equal(loaded.inventory.items.filter((s) => s.present).length, loaded.inventory.numItems);
});

test("removing an item leaves every position-bound extension byte in place", () => {
  const c = realCharacter();
  const ext = () => c.inventory.items.map((s) => [s.extensionData1, s.extensionData2]);
  const before = ext();
  const second = c.inventory.slot(1).data.toJSON();
  c.inventory.slot(0).clear();
  c.inventory.compact();
  assert.deepEqual(ext(), before);
  assert.deepEqual(c.inventory.slot(0).data.toJSON(), second, "the items themselves must still shift up");
});
