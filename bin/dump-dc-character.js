#!/usr/bin/env node
// Decrypts a DC .vms character save and prints the decoded character data
// as JSON (see src/dcCharacter.js for the field layout and how confident
// each part of it is). Does not modify the input file.
//
// Usage: node bin/dump-dc-character.js <character.vms> --seed=HEX

import { readFileSync } from "node:fs";
import { VmsFile } from "../src/vms.js";
import { decryptFixedSizeSection } from "../src/encryption.js";
import { DcCharacterView } from "../src/dcCharacter.js";

const args = process.argv.slice(2);
const seedArg = args.find((a) => a.startsWith("--seed="));
const positional = args.filter((a) => !a.startsWith("--"));

if (positional.length < 1 || !seedArg) {
  console.error("Usage: node bin/dump-dc-character.js <character.vms> --seed=HEX");
  console.error("(the seed isn't stored in the file - see bin/find-dc-seed.js if you don't already have it)");
  process.exit(1);
}

const seed = parseInt(seedArg.slice("--seed=".length), 16) >>> 0;
const bytes = new Uint8Array(readFileSync(positional[0]));
const vms = new VmsFile(bytes);
const decrypted = decryptFixedSizeSection(vms.dataSection, seed, false, { skipChecksum: false });
const character = new DcCharacterView(decrypted);

console.log(
  JSON.stringify(
    {
      header: {
        shortDesc: vms.shortDesc,
        longDesc: vms.longDesc,
        creatorId: vms.creatorId,
        numIcons: vms.numIcons,
        dataSize: vms.dataSize,
      },
      seed: seed.toString(16),
      character: character.toJSON(),
    },
    null,
    2
  )
);
