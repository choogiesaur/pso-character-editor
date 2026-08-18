#!/usr/bin/env node
// Extracts one file from a raw 128KB Dreamcast VMU flash image (see
// src/vmu.js) and writes it out as a standalone .vms-shaped file - the same
// bytes a real console's own file manager would give you. Does not modify
// the input image. Filename matching is exact after trimming trailing
// nulls/spaces (VMU directory filenames are fixed 12-byte fields); run
// bin/list-vmu-files.js first if you're not sure of the exact name.
//
// Usage: node bin/extract-vmu-file.js <vmu-image> <filename> <output-path>

import { readFileSync, writeFileSync } from "node:fs";
import { VmuImage } from "../src/vmu.js";

const [imagePath, filename, outPath] = process.argv.slice(2);
if (!imagePath || !filename || !outPath) {
  console.error("Usage: node bin/extract-vmu-file.js <vmu-image> <filename> <output-path>");
  console.error("(run bin/list-vmu-files.js first to see exact filenames, e.g. PSO______SYS)");
  process.exit(1);
}

const bytes = new Uint8Array(readFileSync(imagePath));
const vmu = new VmuImage(bytes);

const file = vmu.files.find((f) => f.filename === filename);
if (!file) {
  console.error(`"${filename}" not found on this VMU. Files present: ${vmu.files.map((f) => f.filename).join(", ")}`);
  process.exit(1);
}

writeFileSync(outPath, file.extract());
console.log(`Wrote ${outPath} (${file.sizeBytes} bytes)`);
