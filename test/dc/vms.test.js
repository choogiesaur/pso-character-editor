import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VmsFile } from "../../src/vms.js";

test("dc-character-fixture.vms: VMS header checksum verifies", () => {
  const bytes = new Uint8Array(readFileSync("test/dc/dc-character-fixture.vms"));
  const vms = new VmsFile(bytes);
  assert.equal(vms.checksumCorrect, true);
});
