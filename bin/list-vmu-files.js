#!/usr/bin/env node
// Lists every file in a raw 128KB Dreamcast VMU flash image (see src/vmu.js
// for the filesystem layout). Does not modify the input file.
//
// Usage: node bin/list-vmu-files.js <vmu-image>

import { readFileSync } from "node:fs";
import { VmuImage } from "../src/vmu.js";

const path = process.argv[2];
if (!path) {
  console.error("Usage: node bin/list-vmu-files.js <vmu-image>");
  console.error("(a raw 128KB VMU dump - .VMU/.bin/.vmd extensions all hold the same format)");
  process.exit(1);
}

const bytes = new Uint8Array(readFileSync(path));
const vmu = new VmuImage(bytes);

if (!vmu.formatMagicOk) {
  console.error("warning: this doesn't look like a formatted VMU image (root block magic bytes are wrong)");
}

console.log(JSON.stringify(vmu.toJSON(), null, 2));
