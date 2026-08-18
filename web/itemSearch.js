import { isSRankWeaponType } from "../src/itemDetails.js";

let itemNamesPromise = null;

// Item identifier -> name table for GC-era items (data1[0..2], 3 bytes, hex
// e.g. "000100" = "Saber"). Sourced from newserv's system/item-tables/
// names-v3.json. There's no meseta entry here — that's handled as its own
// dedicated field in the UI, not through this search. Confirmed to be
// authentic retail GC data, not private-server-added content: newserv
// generates this file from the real GameCube ItemPMT-gc-v3.prs binary (see
// its ItemParameterTable/ItemNameIndex code), and every entry here matches
// that source exactly.
export function loadItemNames() {
  if (!itemNamesPromise) {
    itemNamesPromise = fetch("./data/item-names.json")
      .then((res) => res.json())
      .then((obj) => new Map(Object.entries(obj)));
  }
  return itemNamesPromise;
}

let dcItemNamesPromise = null;

// Same idea as loadItemNames, but the DC/PC-era table (names-v2.json, 547
// entries vs GC's 1262) - used only to tell which GC items don't exist on
// DC (see isGcExclusive), since DC doesn't have a structured item picker of
// its own yet (see README).
export function loadDcItemNames() {
  if (!dcItemNamesPromise) {
    dcItemNamesPromise = fetch("./data/item-names-dc.json")
      .then((res) => res.json())
      .then((obj) => new Map(Object.entries(obj)));
  }
  return dcItemNamesPromise;
}

// Whether a GC item hex identifier has no equivalent in the DC/PC catalog -
// mostly Episode II content and the S-rank weapon families, neither of
// which existed pre-GC. A handful of items exist on both platforms but
// under a *different* hex ID on DC (e.g. OROTIAGITO is 001000 on GC but
// 000F04 on DC) and so would incorrectly show as GC-exclusive here - newserv
// doesn't provide a cross-version item identity table to resolve that, so
// this is a known, accepted limitation of matching by raw hex ID.
export function isGcExclusive(hex, dcItemNames) {
  return !dcItemNames.has(hex);
}

export const CATEGORIES = ["weapon", "armor", "shield", "unit", "mag", "tool", "techDisk"];

export const CATEGORY_LABELS = {
  weapon: "Weapons",
  armor: "Armor",
  shield: "Shields",
  unit: "Units",
  mag: "Mags",
  tool: "Tools",
  techDisk: "Tech Disks",
};

// Derives the item category from a 3-byte primary-identifier hex string
// (data1[0..2]), matching newserv's category byte conventions (see
// src/ItemData.hh's "QUICK ITEM FORMAT REFERENCE" table).
export function categoryForIdentifier(hex) {
  const category = parseInt(hex.slice(0, 2), 16);
  const subtype = parseInt(hex.slice(2, 4), 16);
  switch (category) {
    case 0x00:
      return "weapon";
    case 0x01:
      if (subtype === 0x01) return "armor";
      if (subtype === 0x02) return "shield";
      if (subtype === 0x03) return "unit";
      return null;
    case 0x02:
      return "mag";
    case 0x03:
      // 03 02 = tech disks: the raw name table has one generic "<TECH-DISK>"
      // row shared by every technique (see itemDetails.js), so it's
      // excluded here rather than shown as a single indistinguishable
      // catalog entry - the item picker (itemEditor.js) injects its own
      // per-technique "techDisk" category entries instead.
      return subtype === 0x02 ? null : "tool";
    default:
      return null; // meseta (0x04) and anything else isn't in the name-search list
  }
}

// Real PSO name tables have genuine cases of multiple distinct catalog items
// sharing one display name with no other in-item field to tell them apart -
// e.g. GC's own table names 6 different shields "Barrier" (010200, 010234,
// 010236-010239) while their neighboring IDs each get a unique name (Core
// Shield, Giga Shield, ...), and all 6 AGITO weapon variants (001001-001006)
// share that one name too. S-rank weapons have the same raw-table quirk (17
// rows per family) but already get a real disambiguator - their own custom
// name - via decoratedItemName, so they're excluded here. For everything
// else, this returns the set of hex identifiers whose name collides with
// another item in the same category, so callers can show *something*
// (their own hex ID) rather than silently presenting indistinguishable
// choices.
export function ambiguousNameHexes(itemNames) {
  const categoryOf = new Map();
  const countsByCategory = new Map();
  for (const [hex, name] of itemNames) {
    const cat = categoryForIdentifier(hex);
    if (!cat) continue;
    const category = parseInt(hex.slice(0, 2), 16);
    const type = parseInt(hex.slice(2, 4), 16);
    if (category === 0x00 && isSRankWeaponType(category, type)) continue;
    categoryOf.set(hex, cat);
    if (!countsByCategory.has(cat)) countsByCategory.set(cat, new Map());
    const counts = countsByCategory.get(cat);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const result = new Set();
  for (const [hex, name] of itemNames) {
    const cat = categoryOf.get(hex);
    if (cat && countsByCategory.get(cat).get(name) > 1) result.add(hex);
  }
  return result;
}

// A handful of the ambiguousNameHexes cases are genuinely distinct,
// individually documented items - not just raw-table duplicates - per PSO's
// community-run item wikis (e.g. wiki.pioneer2.net names these "Agito
// (1977)", "DB's Saber (3069 Chris)", etc). Sourced from newserv's own
// system/tables/names-v4.json, which has these exact labels as reference
// comments (present there but not in names-v3.json, the table this project
// actually uses); spot-verified directly against wiki.pioneer2.net for 5 of
// these 15 (Agito 1977/1980, both "3069" DB's Sabers, and DB's Saber 3067)
// with zero discrepancies, the rest trusted from the same source without
// independently re-checking each one. This project's own name table
// (item-names.json) is deliberately left untouched/matching newserv's
// source exactly (see loadItemNames above) - this is a separate, clearly-
// sourced display-only overlay, not a correction to that table. Doesn't
// cover the ~29 other ambiguousNameHexes groups (Barrier, the weapon-
// special-suffix families, etc.) - not because those aren't real distinct
// items too, just because no equivalent documented label was found.
export const AMBIGUOUS_NAME_LABELS = new Map([
  ["001001", "1975"],
  ["001002", "1983"],
  ["001003", "2001"],
  ["001004", "1991"],
  ["001005", "1977"],
  ["001006", "1980"],
  ["009000", "3062"],
  ["009001", "3067"],
  ["009002", "3069 Chris"],
  ["009003", "3064"],
  ["009004", "3069 Torato"],
  ["009005", "3073"],
  ["009006", "3070"],
  ["009007", "3075"],
  ["009008", "3077"],
]);

// The suffix to append to an ambiguous item's name - a known documented
// label when there is one (see AMBIGUOUS_NAME_LABELS), otherwise the raw
// hex ID as a last resort so at least something distinguishes it. Callers
// are expected to only call this once they've already checked
// ambiguousNameHexes.has(hex).
export function ambiguousNameSuffix(hex) {
  const label = AMBIGUOUS_NAME_LABELS.get(hex);
  return label ? ` (${label})` : ` [${hex}]`;
}

// Appends an "(S-rank)" marker (and the player's custom name, if known) to a
// base item name. S-rank weapons all share their base name with 16 other
// entries in the name table (see itemDetails.js's isSRankWeaponType), so
// without this a name like "TWIN" looks identical to an ordinary item -
// nothing signals that it's actually a custom-rolled, player-named weapon.
export function decoratedItemName(baseName, { isSRank = false, customName = "" } = {}) {
  if (!isSRank) return baseName;
  return customName ? `${baseName} (S-rank: ${customName})` : `${baseName} (S-rank)`;
}
