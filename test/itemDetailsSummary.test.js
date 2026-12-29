import { test } from "node:test";
import assert from "node:assert/strict";
import { describeItemDetails } from "../web/itemDetailsSummary.js";

function bytesFromHex(hex, totalLen = 20) {
  const out = new Uint8Array(totalLen);
  for (let i = 0; i < hex.length / 2; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

// Minimal slot-shaped object - describeItemDetails only needs .present and
// .data.{category,type,buf.bytes,o}, so this avoids depending on the full
// InventoryItemSlotView/ItemDataView machinery for a pure-logic test.
function fakeSlot(hex, present = true) {
  const bytes = bytesFromHex(hex);
  return { present, data: { category: bytes[0], type: bytes[1], buf: { bytes }, o: 0 } };
}

test("empty slot has no details", () => {
  assert.equal(describeItemDetails(fakeSlot("000000000000000000000000", false)), "");
});

test("DRAGON SLAYER: ordinary weapon shows grind and non-zero percentages only, each with a % sign", () => {
  // Real fixture data (test/itemDetails.test.js): grind 34, A.Beast+25/Machine+15/Dark+55.
  const slot = fakeSlot("00020722000002190437030f");
  assert.equal(describeItemDetails(slot), "+34, A.Beast +25%, Machine +15%, Dark +55%");
});

test("a weapon with no grind and no set percentages shows nothing", () => {
  const slot = fakeSlot("000200000000000000000000");
  assert.equal(describeItemDetails(slot), "");
});

test("an untekked weapon isn't mentioned here, since it has a badge by its name", () => {
  const b = bytesFromHex("00020000000000000000000000");
  b[4] |= 0x80; // isUnidentified bit
  const slot = { present: true, data: { category: 0, type: 2, buf: { bytes: b }, o: 0 } };
  assert.equal(describeItemDetails(slot), "");
});

test("SEALED J-SWORD shows its kills and how many it needs", () => {
  assert.equal(describeItemDetails(fakeSlot("003300000000011400008000")), "Native +20%, Kills 0 / 23000");
  assert.equal(describeItemDetails(fakeSlot("00330000000000000000d9d8")), "Kills 23000 / 23000 (ready to unseal)");
});

test("S-rank weapon shows grind and special ability name, not percentages", () => {
  // Real (scrubbed) fixture: grind 250, sRankSpecialId 0 (-> no special name).
  const slot = fakeSlot("007c00fa000002854e800000");
  assert.equal(describeItemDetails(slot), "+250");
});

test("DF FIELD: armor shows slots, DEF, EVP as separate comma-separated entries", () => {
  const slot = fakeSlot("01012a000004300004000000");
  assert.equal(describeItemDetails(slot), "4 slots, DEF +48, EVP +4");
});

test("Celestial Shield: shield shows DEF/EVP but never slots", () => {
  const slot = fakeSlot("010214000000040001000000");
  assert.equal(describeItemDetails(slot), "DEF +4, EVP +1");
});

test("a unit shows its modifier", () => {
  const b = new Uint8Array(20);
  b[0] = 0x01;
  b[1] = 0x03;
  new DataView(b.buffer).setInt16(6, -30, true); // little-endian, matching UnitDetailsView.modifier
  const slot = { present: true, data: { category: 1, type: 3, buf: { bytes: b }, o: 0 } };
  assert.equal(describeItemDetails(slot), "Modifier -30");
});

test("Diwari mag shows level/stats/synchro/IQ/photon blasts as separate comma-separated entries with spaced labels", () => {
  // Real fixture data (test/magStats.test.js): data1 + a placeholder id + data2.
  const slot = fakeSlot("023ec8d0d2092425a21f6200" + "00000000" + "6fc8070a");
  const details = describeItemDetails(slot);
  assert.match(
    details,
    /^Lv\.200, DEF \d+(\.\d+)?, POW \d+(\.\d+)?, DEX \d+(\.\d+)?, MIND \d+(\.\d+)?, Sync \d+%, IQ \d+(, [\w '&]+)*$/
  );
});

test("tools and meseta have no extra details - covered by the Amount/Meseta columns instead", () => {
  assert.equal(describeItemDetails(fakeSlot("03000000000a000000000000")), "");
  assert.equal(describeItemDetails(fakeSlot("04000000000000000000000000")), "");
});
