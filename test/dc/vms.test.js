import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VmsFile } from "../../src/vms.js";

const FIXTURES = "[external psoserver checkout]/tests/saves-vms-quest";

for (const name of ["lionel-v1.vms", "lionel-v2.vms"]) {
  test(`${name}: VMS header checksum verifies`, () => {
    const bytes = new Uint8Array(readFileSync(`${FIXTURES}/${name}`));
    const vms = new VmsFile(bytes);
    assert.equal(vms.checksumCorrect, true);
  });
}
