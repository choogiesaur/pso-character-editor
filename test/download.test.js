import { test } from "node:test";
import assert from "node:assert/strict";
import { downloadBytes, pickerOptions } from "../web/download.js";

test("the save dialog is given the file's own extension", () => {
  assert.deepEqual(pickerOptions("CowTippr.EXE-slot4.psochar").types[0].accept, { "application/octet-stream": [".psochar"] });
  assert.equal(pickerOptions("noextension").types, undefined);
});

// Runs downloadBytes against a stand-in save dialog.
async function save({ pick, write }) {
  const log = [];
  const writable = {
    write: async (b) => (write ? write() : log.push(["write", b])),
    close: async () => log.push("close"),
    abort: async () => log.push("abort"),
  };
  globalThis.window = { showSaveFilePicker: async () => (pick?.(), { createWritable: async () => writable }) };
  globalThis.alert = (m) => log.push(["alert", m]);
  const saved = await downloadBytes("data", "a.raw");
  delete globalThis.window;
  delete globalThis.alert;
  return { saved, log };
}

test("saves through the dialog, stays quiet on cancel, and reports a failed write", async () => {
  assert.deepEqual(await save({}), { saved: true, log: [["write", "data"], "close"] });
  const cancelled = await save({ pick: () => { throw new DOMException("cancelled", "AbortError"); } });
  assert.deepEqual(cancelled, { saved: false, log: [] });
  const failed = await save({ write: () => { throw new Error("disk full"); } });
  assert.deepEqual(failed, { saved: false, log: ["abort", ["alert", "The file wasn't saved: disk full"]] });
});
