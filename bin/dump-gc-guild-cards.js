#!/usr/bin/env node
// Decrypts a GameCube PSO guild card file (PSO_GUILDCARD) and prints the
// address book it holds. Read-only: it never writes to the input.
//
// Takes either a raw memory card image (Dolphin's "Emulated Card 01.raw", or a
// dump of a real card) or a single guild card .gci file. Unlike the Dreamcast
// version there is no seed to recover: GC files are encrypted with the paired
// PSO_SYSTEM file's creation timestamp, so that file has to be available. Given
// a card image it is found automatically; given a loose .gci, point --system at
// it (or pass --seed if you already know the value).
//
// Usage:
//   node bin/dump-gc-guild-cards.js <card.raw | guildcard.gci> [--system=<system.gci>] [--seed=HEX] [--json] [--all]
//
//   --json  machine-readable output instead of the text listing
//   --all   include empty card slots (they are skipped by default)

import { readFileSync } from "node:fs";
import { GcMemoryCard, BLOCK_SIZE } from "../src/gcMemoryCard.js";
import { GciFile, GciSystemFile, GciDataType } from "../src/gci.js";
import { decryptGcGuildCardFile, GcGuildCardFileView, NUM_ENTRIES } from "../src/gcGuildCardFile.js";

// Text fields are fixed-size and the game doesn't clear them, so a shortened
// description can leave the tail of a previous one after the terminator. Shown
// as separate fragments rather than hidden - the game itself stops at the
// first terminator.
function display(text) {
  if (!text) return "";
  return text
    .split("\u0000")
    .map((part) => part.replace(/[\x00-\x1f]/g, " ").trimEnd())
    .filter((part) => part !== "")
    .join(" | ");
}

const args = process.argv.slice(2);
const systemArg = args.find((a) => a.startsWith("--system="));
const seedArg = args.find((a) => a.startsWith("--seed="));
const asJson = args.includes("--json");
const includeEmpty = args.includes("--all");
const positional = args.filter((a) => !a.startsWith("--"));

if (positional.length < 1) {
  console.error("Usage: node bin/dump-gc-guild-cards.js <card.raw | guildcard.gci> [--system=<system.gci>] [--seed=HEX] [--json] [--all]");
  process.exit(1);
}

const path = positional[0];
const bytes = new Uint8Array(readFileSync(path));

function systemSeedFrom(gciBytes, label) {
  const gci = new GciFile(gciBytes);
  if (gci.dataType !== GciDataType.SYSTEM) throw new Error(`${label} is a ${gci.dataType} file, not a system file`);
  return new GciSystemFile(gci.dataSection).round1Seed;
}

let guildGci;
let seed = null;
let seedSource = seedArg ? "given on the command line" : null;

if (seedArg) seed = parseInt(seedArg.slice("--seed=".length), 16) >>> 0;

if (systemArg && seed === null) {
  const systemPath = systemArg.slice("--system=".length);
  seed = systemSeedFrom(new Uint8Array(readFileSync(systemPath)), systemPath);
  seedSource = `creation timestamp of ${systemPath}`;
}

const looksLikeCardImage = bytes.length % BLOCK_SIZE === 0 && bytes.length >= 6 * BLOCK_SIZE;
if (looksLikeCardImage) {
  const card = new GcMemoryCard(bytes);
  const files = card.files.map((f) => ({ ...f, gci: null }));
  let guildEntry = null;
  let systemEntry = null;
  for (const file of files) {
    let gci;
    try {
      gci = new GciFile(file.extract());
    } catch {
      continue;
    }
    if (gci.dataType === GciDataType.GUILD_CARD && !guildEntry) guildEntry = { file, gci };
    if (gci.dataType === GciDataType.SYSTEM && !systemEntry) systemEntry = { file, gci };
  }
  if (!guildEntry) {
    console.error(`${path}: no PSO guild card file on this card (files: ${card.files.map((f) => f.filename).join(", ")})`);
    process.exit(2);
  }
  guildGci = guildEntry.gci;
  if (seed === null) {
    if (!systemEntry) {
      console.error(`${path}: found ${guildEntry.file.filename} but no PSO system file to take the seed from - pass --system= or --seed=`);
      process.exit(2);
    }
    seed = new GciSystemFile(systemEntry.gci.dataSection).round1Seed;
    seedSource = `creation timestamp of ${systemEntry.file.filename} on the same card`;
  }
} else {
  guildGci = new GciFile(bytes);
}

if (guildGci.dataType !== GciDataType.GUILD_CARD) {
  console.error(`${path}: this is a ${guildGci.dataType} file (${guildGci.dataSize} bytes of data), not a guild card file`);
  process.exit(2);
}
if (seed === null) {
  console.error(`${path}: a GC guild card file can only be decrypted with its system file's seed - pass --system=<system.gci> or --seed=HEX`);
  process.exit(2);
}

const plaintext = decryptGcGuildCardFile(guildGci.dataSection, seed);
if (!plaintext) {
  console.error(`${path}: the seed 0x${seed.toString(16).padStart(8, "0")} doesn't decrypt this file (checksum mismatch) - wrong system file?`);
  process.exit(3);
}

const view = new GcGuildCardFileView(plaintext);

if (asJson) {
  console.log(
    JSON.stringify({ source: path, round1Seed: seed.toString(16).padStart(8, "0"), seedSource, ...view.toJSON({ includeEmpty }) }, null, 2)
  );
} else {
  const dump = view.toJSON({ includeEmpty });
  console.log(`${path} (GameCube guild card file)`);
  console.log(`round-1 seed: 0x${seed.toString(16).padStart(8, "0")} (${seedSource})`);
  console.log(`created: ${dump.creationTime ?? "not set"}`);
  console.log(`cards held: ${dump.numPresent} of ${NUM_ENTRIES}`);
  console.log(`blocked senders: ${dump.blockedSenders.length}\n`);

  for (const card of dump.entries) {
    console.log(`[${String(card.index).padStart(3)}] ${display(card.name) || "(no name)"}   guild card #${card.guildCardNumber}`);
    console.log(`      ${card.charClassName}   section ID ${card.sectionIdName}   language ${card.languageName}${card.present ? "" : "   (empty slot)"}`);
    const description = display(card.description?.text);
    if (description) console.log(`      "${description}"`);
    const comment = display(card.comment?.text);
    if (comment) console.log(`      note: "${comment}"`);
  }

  if (dump.blockedSenders.length > 0) {
    console.log("\nblocked senders:");
    for (const card of dump.blockedSenders) {
      console.log(`  ${display(card.name) || "(no name)"}   guild card #${card.guildCardNumber}`);
    }
  }
}
