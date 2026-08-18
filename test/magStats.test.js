import { test } from "node:test";
import assert from "node:assert/strict";
import { MagStatsView, DcMagStatsView } from "../src/magStats.js";

function bytesFromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

// Real mag data pulled from a user's actual GC save (a level-200 "Diwari"
// mag) - see test/gc/gc-character-fixture.gci, character slot 3, inventory
// slot 4. Used here as a ground-truth fixture since we don't have newserv
// unit tests to check against for this format.
const DIWARI_DATA1 = "023ec8d0d2092425a21f6200";
const DIWARI_DATA2 = "6fc8070a";
const DIWARI_ITEM_BYTES = bytesFromHex(DIWARI_DATA1 + "00000000" + DIWARI_DATA2);

test("decodes a real mag's stats correctly", () => {
  const mag = new MagStatsView(DIWARI_ITEM_BYTES, 0);
  assert.equal(mag.defRaw, 2514);
  assert.equal(mag.powRaw, 9508);
  assert.equal(mag.dexRaw, 8098);
  assert.equal(mag.mindRaw, 98);
  assert.equal(mag.level, 200);
  assert.equal(mag.synchro, 111);
  assert.equal(mag.iq, 200);
  assert.equal(mag.color, 10);
  assert.deepEqual(mag.photonBlasts, [0, 2, 5]);
});

test("re-encoding the same stats reproduces the original bytes exactly", () => {
  const bytes = new Uint8Array(20);
  const mag = new MagStatsView(bytes, 0);
  mag.defRaw = 2514;
  mag.powRaw = 9508;
  mag.dexRaw = 8098;
  mag.mindRaw = 98;
  mag.syncLevelByte();
  mag.synchro = 111;
  mag.iq = 200;
  mag.color = 10;
  mag.setPhotonBlasts(0, 2, 5);

  // Bytes 0-1 (category/type) are intentionally untouched by MagStatsView.
  assert.deepEqual(Array.from(bytes.subarray(2, 20)), Array.from(DIWARI_ITEM_BYTES.subarray(2, 20)));
});

test("photon blast slots must be filled center -> right -> left", () => {
  const mag = new MagStatsView(new Uint8Array(20), 0);
  assert.throws(() => mag.setPhotonBlasts(null, 1, null));
  assert.throws(() => mag.setPhotonBlasts(0, null, 1));
  assert.throws(() => mag.setPhotonBlasts(0, 0, null)); // duplicate PB number
});

test("setPhotonBlasts / photonBlasts round-trip for every valid slot combination", () => {
  const mag = new MagStatsView(new Uint8Array(20), 0);
  const cases = [
    [null, null, null],
    [3, null, null],
    [3, 1, null],
    [3, 1, 4],
    [0, 5, 2],
    [5, 4, 3],
  ];
  for (const [center, right, left] of cases) {
    mag.setPhotonBlasts(center, right, left);
    assert.deepEqual(mag.photonBlasts, [center, right, left], `case ${JSON.stringify([center, right, left])}`);
  }
});

// Real mag data pulled from a user's actual DC save (a level-200 mag with
// all three photon blasts). DC/PC (V1/V2) packs DEF/POW/DEX/MIND into fewer
// bits than GC (V3) to make room for the photon-blast-present flags and
// color index, which V3 stores as their own dedicated bytes instead - read
// with the plain V3 field layout, this same mag's stats summed to level
// 855, an impossible value (mag level caps at 200), which is what exposed
// the bug this class fixes. See newserv's
// ItemData::decode_for_version/encode_for_version (src/ItemData.cc) for the
// reference implementation this was ported from.
const DC_MAG_DATA1 = "0224c8dc2092668d3b0f3420";
const DC_MAG_DATA2 = "c6005d80";
const DC_MAG_ITEM_BYTES = bytesFromHex(DC_MAG_DATA1 + "00000000" + DC_MAG_DATA2);

test("decodes a real DC mag's packed stats correctly", () => {
  const mag = new DcMagStatsView(DC_MAG_ITEM_BYTES, 0);
  assert.equal(mag.defRaw, 4640);
  assert.equal(mag.powRaw, 3430);
  assert.equal(mag.dexRaw, 3898);
  assert.equal(mag.mindRaw, 8244);
  assert.equal(mag.level, 200); // matches the stored level byte (data1[2] = 0xc8)
  assert.equal(mag.synchro, 93);
  assert.equal(mag.iq, 198);
  assert.equal(mag.color, 4);
  assert.deepEqual(mag.photonBlasts, [4, 3, 5]);
});

test("re-encoding a real DC mag's decoded stats reproduces the original bytes exactly", () => {
  const bytes = DC_MAG_ITEM_BYTES.slice();
  const mag = new DcMagStatsView(bytes, 0);
  const [center, right, left] = mag.photonBlasts;
  mag.defRaw = mag.defRaw;
  mag.powRaw = mag.powRaw;
  mag.dexRaw = mag.dexRaw;
  mag.mindRaw = mag.mindRaw;
  mag.synchro = mag.synchro;
  mag.iq = mag.iq;
  mag.color = mag.color;
  mag.setPhotonBlasts(center, right, left);
  mag.syncLevelByte();

  assert.deepEqual(Array.from(bytes), Array.from(DC_MAG_ITEM_BYTES));
});

test("DcMagStatsView setPhotonBlasts / photonBlasts round-trip for every valid slot combination", () => {
  const mag = new DcMagStatsView(new Uint8Array(20), 0);
  const cases = [
    [null, null, null],
    [3, null, null],
    [3, 1, null],
    [3, 1, 4],
    [0, 5, 2],
    [5, 4, 3],
  ];
  for (const [center, right, left] of cases) {
    mag.setPhotonBlasts(center, right, left);
    assert.deepEqual(mag.photonBlasts, [center, right, left], `case ${JSON.stringify([center, right, left])}`);
  }
});
