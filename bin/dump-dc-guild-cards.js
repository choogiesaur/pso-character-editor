#!/usr/bin/env node
// Decrypts a Dreamcast PSO guild card file (PSO______GCD) and prints the
// address book it holds - every other player's card the save has collected.
// Read-only: it never writes to the input.
//
// Takes either a whole 128KB VMU image (a .bin/.vmd card dump) or a single
// extracted guild card .vms file. Given a VMU image it also reads the
// character save (PSO______SYS) on the same card, purely to pin down the
// console's serial number exactly - see src/dcGuildCardFile.js for why the
// guild card file alone leaves one bit of it undetermined.
//
// No seed is needed: it is recovered from the save. --seed only overrides
// that, e.g. for a card whose character save is missing and which for some
// reason won't recover on its own.
//
// Usage:
//   node bin/dump-dc-guild-cards.js <vmu.bin | guildcard.vms> [--seed=HEX] [--json] [--all]
//
//   --json  machine-readable output instead of the text listing
//   --all   include empty card slots (they are skipped by default)

import { readFileSync } from "node:fs";
import { VmuImage } from "../src/vmu.js";
import { VmsFile } from "../src/vms.js";
import { recoverDcEncryption } from "../src/dcSeedRecovery.js";
import { decryptGuildCardFile, DcGuildCardFileView, FILE_SIZE } from "../src/dcGuildCardFile.js";

const GUILD_CARD_FILENAME = "PSO______GCD";
const CHARACTER_FILENAME = "PSO______SYS";

// Text fields are fixed-size and the game doesn't clear them, so a shortened
// description leaves the tail of the previous one after the terminator. Shown
// as separate fragments rather than hidden, since the point here is to see
// everything the file holds - the game itself stops at the first terminator.
function display(text) {
  if (!text) return "";
  return text
    .split("\u0000")
    .map((part) => part.replace(/[\x00-\x1f]/g, " ").trimEnd())
    .filter((part) => part !== "")
    .join(" | ");
}

const args = process.argv.slice(2);
const seedArg = args.find((a) => a.startsWith("--seed="));
const asJson = args.includes("--json");
const includeEmpty = args.includes("--all");
const positional = args.filter((a) => !a.startsWith("--"));

if (positional.length < 1) {
  console.error("Usage: node bin/dump-dc-guild-cards.js <vmu.bin | guildcard.vms> [--seed=HEX] [--json] [--all]");
  process.exit(1);
}

const path = positional[0];
const bytes = new Uint8Array(readFileSync(path));

let guildVms;
let knownSeed = seedArg ? parseInt(seedArg.slice("--seed=".length), 16) >>> 0 : null;
let seedSource = seedArg ? "given on the command line" : null;

if (bytes.length === 128 * 1024) {
  const vmu = new VmuImage(bytes);
  const guildEntry = vmu.files.find((f) => f.filename === GUILD_CARD_FILENAME);
  if (!guildEntry) {
    console.error(`${path}: no ${GUILD_CARD_FILENAME} on this VMU (files: ${vmu.files.map((f) => f.filename).join(", ")})`);
    process.exit(2);
  }
  guildVms = new VmsFile(guildEntry.extract());

  if (knownSeed === null) {
    const charEntry = vmu.files.find((f) => f.filename === CHARACTER_FILENAME);
    if (charEntry) {
      const recovered = recoverDcEncryption(new VmsFile(charEntry.extract()).dataSection);
      if (recovered) {
        knownSeed = recovered.round1Seed;
        seedSource = `recovered from ${CHARACTER_FILENAME} on the same VMU`;
      }
    }
  }
} else {
  guildVms = new VmsFile(bytes);
}

const dataSection = guildVms.dataSection;
if (dataSection.length < FILE_SIZE) {
  console.error(`${path}: data section is ${dataSection.length} bytes, expected at least ${FILE_SIZE} - this doesn't look like a guild card file`);
  process.exit(2);
}

// V2 saves label themselves "PSO2/..." in the VMS description; the checksummed
// length differs between the two.
const isV2 = guildVms.shortDesc.text.startsWith("PSO2");

let result = decryptGuildCardFile(dataSection, { knownSeed, isV2 });
if (!result && knownSeed !== null) {
  // The supplied/derived seed didn't check out - fall back to working it out
  // from the guild card file itself before giving up.
  result = decryptGuildCardFile(dataSection, { isV2 });
  if (result) seedSource = "recovered from the guild card file itself";
}
if (!result) {
  console.error(
    `${path}: couldn't decrypt the guild card file` + (knownSeed !== null ? " (the seed given doesn't fit it either)" : "")
  );
  process.exit(3);
}
if (seedSource === null) seedSource = "recovered from the guild card file itself (bit 31 is a guess - see src/dcGuildCardFile.js)";

const view = new DcGuildCardFileView(result.plaintext);

if (asJson) {
  console.log(
    JSON.stringify(
      {
        source: path,
        version: isV2 ? "v2" : "v1",
        round1Seed: result.round1Seed.toString(16).padStart(8, "0"),
        seedSource,
        ...view.toJSON({ includeEmpty }),
      },
      null,
      2
    )
  );
} else {
  const dump = view.toJSON({ includeEmpty });
  console.log(`${path} (${isV2 ? "PSO v2" : "PSO v1"} guild card file)`);
  console.log(`round-1 seed: 0x${result.round1Seed.toString(16).padStart(8, "0")} (${seedSource})`);
  console.log(
    `language: ${dump.settings.languageName}   music volume: ${dump.settings.musicVolume}   sound volume: ${dump.settings.soundVolume}`
  );
  console.log(`created: ${dump.settings.creationTime ?? "not set"}`);
  console.log(`cards held: ${dump.numPresent} of 100\n`);

  for (const card of dump.entries) {
    console.log(`[${String(card.index).padStart(3)}] ${display(card.name) || "(no name)"}   guild card #${card.guildCardNumber}`);
    console.log(`      ${card.charClassName}   section ID ${card.sectionIdName}   language ${card.language}${card.present ? "" : "   (empty slot)"}`);
    const description = display(card.description?.text);
    if (description) console.log(`      "${description}"`);
  }
}
