#!/usr/bin/env node
// Converts a GD-ROM data track referenced from a Dreamcast .gdi file into a
// standalone, mountable ISO9660 image. Does not modify the input track or
// .gdi.
//
// GD-ROM dumps store two things that make the raw track unmountable as-is:
//   1. Some dumps use raw 2352-byte CD frames (12-byte sync + 4-byte header
//      + 2048 bytes of user data + 288 bytes EDC/ECC) rather than plain
//      2048-byte ISO9660 blocks; others (per the .gdi's own sector-size
//      field) are already plain 2048-byte blocks and need no stripping.
//   2. Directory records, the path table, and the PVD's path table pointers
//      all encode absolute physical GD-ROM LBAs (the high-density data area
//      starts at LBA 45000 on a real disc), not addresses relative to the
//      start of this standalone track file.
// This strips (1) when needed and rewrites every extent field to fix (2),
// producing a plain ISO9660 image any generic tool (loop mount, 7z, etc.)
// can read.
//
// Usage: node bin/gdi-track-to-iso.js <game.gdi> <output.iso> [track-number]
// Defaults to the last data track in the .gdi, which is the GD-ROM
// high-density area (the real game filesystem) on every disc seen so far.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const RAW_SECTOR_SIZE = 2352;
const HEADER_SIZE = 16; // sync(12) + header(4); no XA subheader on GD-ROM data tracks
const DATA_SIZE = 2048;
const PVD_SECTOR = 16;

const [gdiPath, outPath, trackArg] = process.argv.slice(2);
if (!gdiPath || !outPath) {
  console.error("Usage: node bin/gdi-track-to-iso.js <game.gdi> <output.iso> [track-number]");
  process.exit(1);
}

function parseGdi(path) {
  const lines = readFileSync(path, "utf8").trim().split(/\r?\n/);
  const count = parseInt(lines[0], 10);
  return lines.slice(1, 1 + count).map((line) => {
    const [num, lba, type, sectorSize, filename, pregap] = line.trim().split(/\s+/);
    return {
      num: parseInt(num, 10),
      lba: parseInt(lba, 10),
      type: parseInt(type, 10),
      sectorSize: parseInt(sectorSize, 10),
      filename,
      pregap: parseInt(pregap, 10),
    };
  });
}

const tracks = parseGdi(gdiPath);
const dataTracks = tracks.filter((t) => t.type === 4);
if (dataTracks.length === 0) {
  console.error(`No data tracks found in ${gdiPath}`);
  process.exit(1);
}
const track = trackArg
  ? tracks.find((t) => t.num === parseInt(trackArg, 10))
  : dataTracks[dataTracks.length - 1];
if (!track) {
  console.error(`Track ${trackArg} not found in ${gdiPath}`);
  process.exit(1);
}
if (track.sectorSize !== RAW_SECTOR_SIZE && track.sectorSize !== DATA_SIZE) {
  console.error(
    `Track ${track.num} (${track.filename}) has sector size ${track.sectorSize}. ` +
      `This tool only handles raw Mode1/2352 or plain 2048-byte data tracks.`
  );
  process.exit(1);
}
const isRaw = track.sectorSize === RAW_SECTOR_SIZE;

const rawPath = join(dirname(gdiPath), track.filename);
const raw = readFileSync(rawPath);
if (raw.length % track.sectorSize !== 0) {
  console.error(`${rawPath} size ${raw.length} is not a multiple of ${track.sectorSize}`);
  process.exit(1);
}
const sectorCount = raw.length / track.sectorSize;

// --- Strip raw sector headers/ECC down to plain 2048-byte blocks, if the
// track isn't already in that format ---
let iso;
if (isRaw) {
  iso = Buffer.alloc(sectorCount * DATA_SIZE);
  for (let i = 0; i < sectorCount; i++) {
    raw.copy(iso, i * DATA_SIZE, i * RAW_SECTOR_SIZE + HEADER_SIZE, i * RAW_SECTOR_SIZE + HEADER_SIZE + DATA_SIZE);
  }
} else {
  iso = Buffer.from(raw);
}

// --- Rebase absolute GD-ROM LBAs to addresses relative to this file ---
const baseLba = track.lba;
const pvdOff = PVD_SECTOR * DATA_SIZE;
if (iso.toString("ascii", pvdOff + 1, pvdOff + 6) !== "CD001" || iso[pvdOff] !== 1) {
  console.error("Sector 16 is not a Primary Volume Descriptor - unexpected disc layout, aborting patch.");
  process.exit(1);
}

function patchExtentPair(off) {
  // Directory record / PVD root-dir extent fields: 4 bytes LE followed by 4 bytes BE
  const value = iso.readUInt32LE(off) - baseLba;
  iso.writeUInt32LE(value, off);
  iso.writeUInt32BE(value, off + 4);
  return value;
}

function patchSingleLE(off) {
  const value = iso.readUInt32LE(off);
  if (value === 0) return 0;
  const rebased = value - baseLba;
  iso.writeUInt32LE(rebased, off);
  return rebased;
}

function patchSingleBE(off) {
  const value = iso.readUInt32BE(off);
  if (value === 0) return 0;
  const rebased = value - baseLba;
  iso.writeUInt32BE(rebased, off);
  return rebased;
}

// Path table location pointers (PVD offsets per ECMA-119 8.4.19-8.4.22)
const pathTableSize = iso.readUInt32LE(pvdOff + 132);
const typeLLba = patchSingleLE(pvdOff + 140);
patchSingleLE(pvdOff + 144); // optional Type L copy, if present
const typeMLba = patchSingleBE(pvdOff + 148);
patchSingleBE(pvdOff + 152); // optional Type M copy, if present

// Root directory record embedded in the PVD (offset 156, extent field at +2)
const rootExtent = patchExtentPair(pvdOff + 156 + 2);
const rootSize = iso.readUInt32LE(pvdOff + 156 + 10);

// --- Walk the directory tree, patching every record's extent field ---
const visited = new Set();
const queue = [{ lba: rootExtent, size: rootSize }];
while (queue.length > 0) {
  const { lba, size } = queue.shift();
  if (visited.has(lba)) continue;
  visited.add(lba);
  const start = lba * DATA_SIZE;
  let pos = 0;
  while (pos < size) {
    const recStart = start + pos;
    const recLen = iso[recStart];
    if (recLen === 0) {
      pos = (Math.floor(pos / DATA_SIZE) + 1) * DATA_SIZE; // skip to next sector
      continue;
    }
    const flags = iso[recStart + 25];
    const extent = patchExtentPair(recStart + 2);
    if (flags & 0x02) {
      const dataLength = iso.readUInt32LE(recStart + 10);
      queue.push({ lba: extent, size: dataLength });
    }
    pos += recLen;
  }
}

// --- Patch the path table copies (Type L = little-endian, Type M = big-endian) ---
function patchPathTable(lba, readExtent, writeExtent) {
  const start = lba * DATA_SIZE;
  let pos = 0;
  while (pos < pathTableSize) {
    const lenDi = iso[start + pos];
    if (lenDi === 0) break;
    const extentOff = start + pos + 2;
    writeExtent(extentOff, readExtent(extentOff) - baseLba);
    pos += 8 + lenDi + (lenDi % 2);
  }
}
patchPathTable(
  typeLLba,
  (o) => iso.readUInt32LE(o),
  (o, v) => iso.writeUInt32LE(v, o)
);
patchPathTable(
  typeMLba,
  (o) => iso.readUInt32BE(o),
  (o, v) => iso.writeUInt32BE(v, o)
);

writeFileSync(outPath, iso);
console.log(`${rawPath} -> ${outPath}`);
console.log(`track ${track.num}, base LBA ${baseLba}, ${sectorCount} sectors, ${iso.length} bytes`);
