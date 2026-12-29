// Category-specific detail fields for the unified item editor dialog (see
// itemEditor.js). Each builder returns { element, commit }, matching the
// pattern in magEditor.js: `commit()` writes the form's current values back
// into the underlying WeaponDetailsView/ArmorOrShieldDetailsView/etc.
import { labeledInput, numberField, checkboxField } from "./dialogFields.js";
import { WEAPON_SPECIAL_NAMES, WEAPON_SPECIAL_GROUPS, S_RANK_SPECIAL_NAMES, WeaponDetailsView, UNSEAL_KILLS, MAX_KILL_COUNT, TECHNIQUE_NAMES } from "../src/itemDetails.js";

// `max` is undefined when the item's own limits aren't known.
const withMax = (label, max) => (max === undefined ? label : `${label} (max ${max})`);
const signed = (n) => (n > 0 ? `+${n}` : String(n));

// The part of an item's stats that comes from its type and isn't in the save.
function baseStatsNote(parts) {
  const note = document.createElement("p");
  note.className = "hint item-base-stats";
  note.textContent = `Base stats, set by the game: ${parts.filter(Boolean).join(", ")}.`;
  return note;
}
const boostText = (boost) => boost && `${signed(boost[1])} ${boost[0]}`;

function selectField(label, options, currentIndex) {
  const select = document.createElement("select");
  options.forEach((name, i) => {
    if (name === null && i !== 0) return; // only index 0 may be the blank/"none" option
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = name ?? "(none)";
    if (i === currentIndex) opt.selected = true;
    select.appendChild(opt);
  });
  return { field: labeledInput(label, select), select };
}

// Same idea as selectField, but for a flat name array that's more useful to
// browse grouped (see WEAPON_SPECIAL_GROUPS) - options are still valued by
// their index into `allNames` (what actually gets written back to the item),
// just presented under <optgroup>s ordered per `groups` instead of in raw
// index order.
function groupedSelectField(label, groups, allNames, currentIndex) {
  const select = document.createElement("select");
  const noneOpt = document.createElement("option");
  noneOpt.value = "0";
  noneOpt.textContent = "(none)";
  if (currentIndex === 0) noneOpt.selected = true;
  select.appendChild(noneOpt);

  for (const { label: groupLabel, names } of groups) {
    const optgroup = document.createElement("optgroup");
    optgroup.label = groupLabel;
    for (const name of names) {
      const i = allNames.indexOf(name);
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = name;
      if (i === currentIndex) opt.selected = true;
      optgroup.appendChild(opt);
    }
    select.appendChild(optgroup);
  }
  return { field: labeledInput(label, select), select };
}

// `stats`, here and below, is the item's entry in web/data/item-stats-gc.json
// (zeros are left out of it), or null if there isn't one.
export function buildWeaponSection(weapon, stats = null) {
  const container = document.createElement("div");
  if (stats) {
    const needs = Object.entries(stats.needs ?? {}).map(([stat, v]) => `${v} ${stat.toUpperCase()}`);
    container.appendChild(baseStatsNote([
      `ATP ${stats.atp[0]}–${stats.atp[1]}`,
      `ATA ${stats.ata ?? 0}`,
      stats.mst && `MST ${stats.mst}`,
      boostText(stats.boost),
      needs.length > 0 && `needs ${needs.join(" and ")} to equip`,
    ]));
  }
  const grid = document.createElement("div");
  grid.className = "field-grid";

  const grindField = numberField(withMax("Grind", stats ? stats.grind ?? 0 : undefined), weapon.grind, { min: 0, max: 255 });
  grid.appendChild(grindField);
  const grindInput = grindField.querySelector("input");

  let commitExtra = () => {};

  if (weapon.isSRank) {
    const note = document.createElement("p");
    note.className = "hint";
    note.textContent = "S-rank weapon: has a custom name and its own special-ability list instead of grind percentages.";
    container.appendChild(note);

    const { field: specialField, select: specialSelect } = selectField(
      "Special ability",
      S_RANK_SPECIAL_NAMES,
      weapon.sRankSpecialId
    );
    grid.appendChild(specialField);

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.maxLength = 8;
    nameInput.value = weapon.customName;
    nameInput.title = `Valid characters: A-Z (plus a few symbols the game's character set includes: ${WeaponDetailsView.validNameChars.slice(26)})`;
    grid.appendChild(labeledInput("Custom name", nameInput));

    commitExtra = () => {
      weapon.sRankSpecialId = Number(specialSelect.value);
      weapon.customName = nameInput.value;
    };
  } else {
    const unidentifiedField = checkboxField("Untekked", weapon.isUnidentified);
    grid.appendChild(unidentifiedField);
    const unidentifiedInput = unidentifiedField.querySelector("input");

    const { field: specialField, select: specialSelect } = groupedSelectField(
      "Special attack",
      WEAPON_SPECIAL_GROUPS,
      WEAPON_SPECIAL_NAMES,
      stats?.special ?? weapon.specialId
    );
    // The game ignores the saved special on these and always writes 0 there.
    const hasFixedSpecial = stats?.special !== undefined;
    if (hasFixedSpecial) {
      specialSelect.disabled = true;
      specialField.querySelector("span").textContent = "Special attack (built in)";
    }
    grid.appendChild(specialField);

    const pct = weapon.percentages;
    const nativeField = numberField("Native %", pct.native, { min: -128, max: 127 });
    const aBeastField = numberField("A.Beast %", pct.aBeast, { min: -128, max: 127 });
    const machineField = numberField("Machine %", pct.machine, { min: -128, max: 127 });
    const darkField = numberField("Dark %", pct.dark, { min: -128, max: 127 });
    const hitField = numberField("Hit %", pct.hit, { min: -128, max: 127 });
    grid.append(nativeField, aBeastField, machineField, darkField, hitField);

    // Offered on every SEALED J-SWORD, so that one without a counter gets it back.
    let killsInput = null;
    if (weapon.killCount !== null || weapon.isSealedJSword) {
      const label = weapon.isSealedJSword ? `Kills (unseals at ${UNSEAL_KILLS})` : "Kills";
      const killsField = numberField(label, weapon.killCount ?? 0, { min: 0, max: MAX_KILL_COUNT });
      killsInput = killsField.querySelector("input");
      grid.appendChild(killsField);
      const note = document.createElement("p");
      note.className = "hint";
      note.textContent = "This weapon counts kills. The count takes up one of the 3 percentage slots, so only 2 percentages can be set.";
      container.appendChild(note);
    }

    commitExtra = () => {
      weapon.isUnidentified = unidentifiedInput.checked;
      if (!hasFixedSpecial) weapon.specialId = Number(specialSelect.value);
      // First, because it decides how many percentages fit.
      if (killsInput) weapon.killCount = Number(killsInput.value);
      weapon.setPercentages({
        native: Number(nativeField.querySelector("input").value),
        aBeast: Number(aBeastField.querySelector("input").value),
        machine: Number(machineField.querySelector("input").value),
        dark: Number(darkField.querySelector("input").value),
        hit: Number(hitField.querySelector("input").value),
      });
    };
  }

  container.appendChild(grid);

  return {
    element: container,
    commit() {
      weapon.grind = Number(grindInput.value);
      commitExtra();
    },
  };
}

export function buildArmorOrShieldSection(item, stats = null) {
  const container = document.createElement("div");
  if (stats) {
    container.appendChild(baseStatsNote([
      `DFP ${stats.dfp ?? 0}`,
      `EVP ${stats.evp ?? 0}`,
      boostText(stats.boost),
      `needs level ${stats.level} to equip`,
    ]));
  }
  const grid = document.createElement("div");
  grid.className = "field-grid";

  let slotsField = null;
  if (!item.isShield) {
    slotsField = numberField("Slots", item.slots, { min: 0, max: 4 });
    grid.appendChild(slotsField);
  }

  const defField = numberField(withMax("DEF bonus", stats ? stats.dfpMax ?? 0 : undefined), item.defenseBonus, { min: -999, max: 999 });
  const evpField = numberField(withMax("EVP bonus", stats ? stats.evpMax ?? 0 : undefined), item.evasionBonus, { min: -999, max: 999 });
  grid.append(defField, evpField);
  container.appendChild(grid);

  return {
    element: container,
    commit() {
      if (slotsField) item.slots = Number(slotsField.querySelector("input").value);
      item.defenseBonus = Number(defField.querySelector("input").value);
      item.evasionBonus = Number(evpField.querySelector("input").value);
    },
  };
}

export function buildUnitSection(unit, stats = null) {
  const container = document.createElement("div");
  if (stats?.effect) container.appendChild(baseStatsNote([boostText([stats.effect[0], stats.effect[1]])]));
  const grid = document.createElement("div");
  grid.className = "field-grid";

  const modifierField = numberField(stats?.step ? `Modifier (${stats.step} is +, ${stats.step * 2} is ++)` : "Modifier", unit.modifier, { min: -999, max: 999 });
  grid.appendChild(modifierField);
  container.appendChild(grid);

  return {
    element: container,
    commit() {
      unit.modifier = Number(modifierField.querySelector("input").value);
    },
  };
}

export function buildTechDiskSection(techDisk) {
  const container = document.createElement("div");
  const grid = document.createElement("div");
  grid.className = "field-grid";

  const { field: techField, select: techSelect } = selectField("Technique", TECHNIQUE_NAMES, techDisk.technique);
  grid.appendChild(techField);

  const levelField = numberField("Level", techDisk.level, { min: 1, max: 256 });
  grid.appendChild(levelField);

  container.appendChild(grid);

  return {
    element: container,
    commit() {
      techDisk.technique = Number(techSelect.value);
      techDisk.level = Number(levelField.querySelector("input").value);
    },
  };
}

export function buildToolSection(tool, maxStack) {
  const container = document.createElement("div");
  const grid = document.createElement("div");
  grid.className = "field-grid";

  const stackField = numberField(withMax("Stack count", maxStack), tool.stackCount, {
    min: 0,
    max: 99,
    title: "Only meaningful for stackable tools (e.g. Monomate); ignored by the game otherwise.",
  });
  grid.appendChild(stackField);
  container.appendChild(grid);

  return {
    element: container,
    commit() {
      tool.stackCount = Number(stackField.querySelector("input").value);
    },
  };
}
