#!/usr/bin/env node
// Decrypts a GC system+character .gci pair and prints the full character
// file as JSON, for easy grepping/querying without re-running one-off
// decrypt scripts each time. Does not modify the input files.
//
// Usage: node bin/dump-gc-character.js <system.gci> <character.gci> [--seed=HEX]

import { readFileSync } from "node:fs";
import { seedFromSystemFile, openGciCharacterFile } from "../src/gcSaveEditor.js";

const args = process.argv.slice(2);
const seedArg = args.find((a) => a.startsWith("--seed="));
const positional = args.filter((a) => !a.startsWith("--"));

if (positional.length < 2 && !seedArg) {
  console.error("Usage: node bin/dump-gc-character.js <system.gci> <character.gci> [--seed=HEX]");
  console.error("   or: node bin/dump-gc-character.js <character.gci> --seed=HEX");
  process.exit(1);
}

let seed;
let characterPath;
if (positional.length >= 2) {
  const systemBytes = new Uint8Array(readFileSync(positional[0]));
  seed = seedFromSystemFile(systemBytes);
  characterPath = positional[1];
} else {
  seed = parseInt(seedArg.slice("--seed=".length), 16) >>> 0;
  characterPath = positional[0];
}

const characterBytes = new Uint8Array(readFileSync(characterPath));
const { characterFile } = openGciCharacterFile(characterBytes, seed);

console.log(JSON.stringify({ seed: seed.toString(16), serialNumber: characterFile.serialNumber, characters: characterFile.characters.map((c) => c.toJSON()) }, null, 2));
