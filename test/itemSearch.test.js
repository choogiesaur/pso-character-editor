import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ambiguousNameHexes, categoryForIdentifier, isGcExclusive } from "../web/itemSearch.js";

function realItemNames() {
  const obj = JSON.parse(readFileSync("web/data/item-names.json"));
  return new Map(Object.entries(obj));
}

function realDcItemNames() {
  const obj = JSON.parse(readFileSync("web/data/item-names-dc.json"));
  return new Map(Object.entries(obj));
}

test("ambiguousNameHexes flags real same-category name collisions (AGITO, Barrier) found while investigating the item picker", () => {
  const names = realItemNames();
  const flagged = ambiguousNameHexes(names);

  // All 6 AGITO weapon variants share their name with no other field to
  // tell them apart (see itemSearch.js's comment for the source table).
  for (const hex of ["001001", "001002", "001003", "001004", "001005", "001006"]) {
    assert.ok(flagged.has(hex), `expected ${hex} (AGITO) to be flagged as ambiguous`);
  }
  // OROTIAGITO (001000) has its own unique name - not part of the collision.
  assert.equal(flagged.has("001000"), false);

  // 6 shields literally named "Barrier" while their neighboring IDs
  // (Shield, Core Shield, Giga Shield, ...) each have a unique name.
  for (const hex of ["010200", "010234", "010236", "010237", "010238", "010239"]) {
    assert.ok(flagged.has(hex), `expected ${hex} (Barrier) to be flagged as ambiguous`);
  }
  assert.equal(flagged.has("010201"), false); // "Shield" - unique name, not part of the collision
});

test("ambiguousNameHexes excludes S-rank weapons - they already have their own disambiguator (the player's custom name)", () => {
  const names = realItemNames();
  const flagged = ambiguousNameHexes(names);
  // TWIN (007C00-007C10): 17 rows sharing one name in the raw table, same
  // quirk as AGITO/Barrier, but S-rank weapons carry a real per-instance
  // custom name instead, so the picker's own S-rank family dedup plus
  // decoratedItemName's "(S-rank: ...)" suffix already solves this - no
  // hex suffix needed on top of that.
  for (let i = 0; i <= 0x10; i++) {
    const hex = "007C" + i.toString(16).padStart(2, "0").toUpperCase();
    assert.equal(flagged.has(hex), false, `expected S-rank hex ${hex} to be excluded`);
  }
});

test("ambiguousNameHexes only compares within the same category - identical names in different categories aren't flagged", () => {
  const names = realItemNames();
  const flagged = ambiguousNameHexes(names);
  // "????" appears as a placeholder name in 4 unrelated categories (armor,
  // shield, unit, mag) - each category only has one occurrence of it, so
  // there's nothing ambiguous to resolve within any single category list.
  const placeholderHexes = ["010135", "010285", "010348", "024200"];
  const categories = new Set(placeholderHexes.map((h) => categoryForIdentifier(h)));
  assert.equal(categories.size, 4, "sanity check: these should span 4 distinct categories");
  for (const hex of placeholderHexes) {
    assert.equal(flagged.has(hex), false, `expected ${hex} ("????") to not be flagged - it's alone in its category`);
  }
});

test("isGcExclusive: real DC/PC table (547 items) is a near-subset of GC's (1262) - S-rank families and Episode II content are GC-only", () => {
  const gcNames = realItemNames();
  const dcNames = realDcItemNames();
  assert.equal(gcNames.size, 1262);
  assert.equal(dcNames.size, 547);

  // 007C00 is the ordinary "TWIN" weapon type, which exists on both
  // platforms - but the 16 extra rows GC's table carries for its S-rank
  // special-ability lookup (007C01-007C10) don't exist on DC at all.
  assert.equal(isGcExclusive("007C00", dcNames), false);
  for (const hex of ["007C01", "007C10"]) {
    assert.ok(isGcExclusive(hex, dcNames), `expected S-rank row ${hex} to be GC-exclusive`);
  }

  // Monomate (a basic V1-era consumable) exists on both platforms under the
  // same hex ID.
  assert.equal(isGcExclusive("030000", dcNames), false);

  const exclusiveCount = [...gcNames.keys()].filter((hex) => isGcExclusive(hex, dcNames)).length;
  assert.equal(exclusiveCount, 717);
});
