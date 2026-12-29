import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyItemDefaults, itemStats, setQuantity } from "../src/itemDefaults.js";
import { InventoryItemSlotView, BankItemSlotView } from "../src/gcCharacter.js";
import { MagStatsView } from "../src/magStats.js";

const TABLE = JSON.parse(readFileSync(new URL("../web/data/item-stats-gc.json", import.meta.url)));
const newItem = (View, hex, table = TABLE) => {
  const slot = new View(new Uint8Array(0x40), 0);
  slot.data.setItemByPrimaryIdentifier(hex);
  applyItemDefaults(table, slot);
  return slot;
};

test("stats are found for ordinary items, and for S-ranks whatever their special", () => {
  const stats = (hex) => itemStats(TABLE, newItem(BankItemSlotView, hex).data);
  assert.deepEqual(stats("000100"), { atp: [40, 55], ata: 30, grind: 35, needs: { atp: 30 } }); // Saber
  assert.deepEqual(stats("010100"), { dfp: 5, evp: 5, dfpMax: 2, evpMax: 2, level: 1 }); // Frame
  assert.deepEqual(stats("010300"), { effect: ["ATP", 5], step: 1 }); // Knight/Power
  assert.equal(stats("007005"), stats("007000"));
  assert.equal(stats("030000"), null);
});

test("shields list the bonus limits the game applies, which are stored in the other order", () => {
  const { dfpMax, evpMax } = TABLE["010229"] ?? {};
  assert.ok(dfpMax !== undefined && evpMax !== undefined);
  const uneven = Object.entries(TABLE).filter(([k, s]) => k.startsWith("0102") && s.dfpMax !== s.evpMax);
  assert.equal(uneven.length, 9);
  for (const [, s] of uneven) assert.ok(s.dfpMax < s.evpMax);
});

test("quantity starts at 1 where there is one", () => {
  const monomate = newItem(InventoryItemSlotView, "030000");
  assert.equal(monomate.amount, 1);
  assert.equal(monomate.data.data1Hex, "030000000001000000000000");
  // A bank slot has its own count, for every kind of item.
  assert.equal(newItem(BankItemSlotView, "030000").amount, 1);
  const saber = newItem(BankItemSlotView, "000100");
  assert.equal(saber.amount, 1);
  assert.equal(saber.data.data1Hex, "000100000000000000000000");
  // Not stackable, so byte 5 isn't a count.
  assert.equal(newItem(InventoryItemSlotView, "030900").data.data1Hex, "030900000000000000000000");
});

test("setting a bank stack updates both counts", () => {
  const slot = newItem(BankItemSlotView, "030000");
  setQuantity(slot, 7);
  assert.equal(slot.amount, 7);
  assert.equal(slot.data.buf.u8(slot.data.o + 5), 7);
});

test("mags start at level 5 with their form's photon blast", () => {
  const mag = (hex, table) => {
    const { data } = newItem(InventoryItemSlotView, hex, table);
    return new MagStatsView(data.buf.bytes, data.o).toJSON();
  };
  const plain = { def: 5, pow: 0, dex: 0, mind: 0, level: 5, synchro: 40, iq: 0, color: 18, photonBlasts: [null, null, null] };
  assert.deepEqual(mag("020000"), plain);
  assert.deepEqual(mag("020100"), { ...plain, photonBlasts: [0, null, null] }); // Varuna: Farlla
  assert.deepEqual(mag("021900"), { ...plain, photonBlasts: [4, null, null] }); // Vritra: Leilla
  assert.deepEqual(mag("020100", null), plain); // table not loaded yet
  assert.equal(newItem(InventoryItemSlotView, "020000").data.buf.u8(8 + 2), 5, "level byte");
});

test("a new SEALED J-SWORD is ready to count kills", () => {
  assert.equal(newItem(InventoryItemSlotView, "003300").data.data1Hex, "003300000000000000008000");
});
