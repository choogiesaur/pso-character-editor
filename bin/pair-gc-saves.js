#!/usr/bin/env node
// Given one or more directories of GC .gci files, works out which SYSTEM
// file's round-1 seed actually decrypts which CHARACTER file, instead of
// trusting filenames or folder layout - useful when memory card backups
// have been split/renamed/reorganized and it's no longer obvious which
// system file goes with which character (see README's Status section for
// why GC character files need their paired system file's seed at all).
// Read-only - never modifies any input file.
//
// Files are found by content (GciFile.dataType), not filename pattern, so
// any real GC system/character .gci files work regardless of what they're
// named.
//
// Usage: node bin/pair-gc-saves.js <directory> [<directory> ...]

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { GciFile, GciSystemFile, GciDataType, decryptGciCharacterData } from "../src/gci.js";
import { GcCharacterFileView } from "../src/gcCharacter.js";

const dirs = process.argv.slice(2);
if (dirs.length === 0) {
  console.error("Usage: node bin/pair-gc-saves.js <directory> [<directory> ...]");
  process.exit(1);
}

function findGciFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...findGciFiles(full));
      continue;
    }
    if (!name.toLowerCase().endsWith(".gci")) continue;
    out.push(full);
  }
  return out;
}

function classify(path, baseDir) {
  let bytes;
  try {
    bytes = new Uint8Array(readFileSync(path));
  } catch {
    return null;
  }
  let gci;
  try {
    gci = new GciFile(bytes);
  } catch {
    return null;
  }
  const label = relative(baseDir, path) || path;
  if (gci.dataType === GciDataType.SYSTEM) {
    const sys = new GciSystemFile(gci.dataSection);
    return { kind: "system", label, path, seed: sys.round1Seed };
  }
  if (gci.dataType === GciDataType.CHARACTER) {
    return { kind: "character", label, path, gci };
  }
  return null;
}

function describeSlots(decrypted) {
  const cf = new GcCharacterFileView(decrypted);
  return cf.characters
    .map((c, i) => (c.isEmpty ? null : { slot: i, level: c.level, class: c.disp.visual.charClass, sectionId: c.disp.visual.sectionId }))
    .filter(Boolean);
}

const allFiles = dirs.flatMap((d) => findGciFiles(d).map((p) => classify(p, d)).filter(Boolean));
const systems = allFiles.filter((f) => f.kind === "system");
const characters = allFiles.filter((f) => f.kind === "character");

console.log(`Found ${systems.length} system file(s), ${characters.length} character file(s).\n`);

for (const c of characters) {
  const matches = [];
  const softMatches = [];
  for (const s of systems) {
    try {
      const decrypted = decryptGciCharacterData(c.gci.dataSection, s.seed, {});
      matches.push({ system: s, slots: describeSlots(decrypted) });
    } catch {
      try {
        const decrypted = decryptGciCharacterData(c.gci.dataSection, s.seed, { skipChecksum: true });
        const cf = new GcCharacterFileView(decrypted);
        const populated = cf.characters.filter((ch) => !ch.isEmpty);
        if (populated.length > 0 && populated.every((ch) => ch.signature === 0xa205b064)) {
          softMatches.push({ system: s, slots: describeSlots(decrypted) });
        }
      } catch {
        // not even structurally close - wrong seed
      }
    }
  }

  console.log(`${c.label}:`);
  if (matches.length > 0) {
    for (const m of matches) {
      console.log(`  PAIRS WITH ${m.system.label} (checksum verifies) - ${JSON.stringify(m.slots)}`);
    }
  } else if (softMatches.length > 0) {
    for (const m of softMatches) {
      console.log(`  LIKELY PAIRS WITH ${m.system.label} (right seed - the decoded signature magic constant lands correctly in every populated slot - but the stored checksum doesn't verify, so this editor still refuses to load it as-is) - ${JSON.stringify(m.slots)}`);
    }
  } else {
    console.log(`  no matching system file found among the ${systems.length} tried`);
  }
  console.log();
}
