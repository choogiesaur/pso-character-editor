// GameCube-only sections of the Details tab: materials, techniques,
// appearance and messages.

import { MATERIAL_STATS, MAX_TECHNIQUE_LEVEL, NUM_TECHNIQUES, appearanceCounts } from "../src/gcCharacter.js";
import { TECHNIQUE_NAMES } from "../src/itemDetails.js";

const MATERIALS = [
  ["hp", "HP", 127],
  ["tp", "TP", 127],
  ["power", "Power", 255],
  ["mind", "Mind", 255],
  ["evade", "Evade", 255],
  ["def", "Def", 255],
  ["luck", "Luck", 255],
];

// Kept across re-renders and character switches.
let adjustStats = true;

export function section(title, hintText) {
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = title;
  fieldset.appendChild(legend);
  if (hintText) {
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = hintText;
    fieldset.appendChild(hint);
  }
  return fieldset;
}

export function grid(parent, className = "field-grid") {
  const el = document.createElement("div");
  el.className = className;
  parent.appendChild(el);
  return el;
}

export function field(labelText, input) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const label = document.createElement("label");
  label.textContent = labelText;
  input.setAttribute("aria-label", labelText);
  wrap.append(label, input);
  return wrap;
}

// These values land in single bytes or index game assets, so out-of-range
// input is clamped rather than stored.
export function numberInput(value, onChange, { min = 0, max, step = 1 }) {
  const input = document.createElement("input");
  input.type = "number";
  Object.assign(input, { min, max, step });
  input.value = value;
  input.addEventListener("change", () => {
    const n = Math.min(max, Math.max(min, Number(input.value) || 0));
    const clamped = step === 1 ? Math.trunc(n) : n;
    input.value = clamped;
    onChange(clamped);
  });
  return input;
}

export function renderMaterials(c, rerender) {
  const total = Object.keys(MATERIAL_STATS).reduce((sum, m) => sum + c.inventory.material(m), 0);
  const fieldset = section("Materials used", `Power, Mind, Evade, Def and Luck total: ${total}. Limits aren't enforced here.`);
  const row = grid(fieldset, "field-grid compact");
  for (const [key, label, max] of MATERIALS) {
    row.appendChild(field(label, numberInput(c.inventory.material(key), (v) => {
      if (adjustStats) c.setMaterialAndStat(key, v);
      else c.inventory.setMaterial(key, v);
      rerender();
    }, { max })));
  }

  const label = document.createElement("label");
  label.className = "hint";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = adjustStats;
  checkbox.addEventListener("change", () => (adjustStats = checkbox.checked));
  label.append(checkbox, " Also change the matching stat by 2 per material (HP and TP have no saved stat to change)");
  fieldset.appendChild(label);
  return fieldset;
}

export function renderTechniques(c) {
  const fieldset = section("Techniques", "0 means not learned. Class limits aren't checked.");
  const row = grid(fieldset, "field-grid compact");
  for (let i = 0; i < NUM_TECHNIQUES; i++) {
    row.appendChild(field(TECHNIQUE_NAMES[i], numberInput(c.techniqueLevel(i), (v) => c.setTechniqueLevel(i, v), { max: MAX_TECHNIQUE_LEVEL })));
  }
  return fieldset;
}

const toHex = (...rgb) => "#" + rgb.map((v) => Math.min(v, 255).toString(16).padStart(2, "0")).join("");

export function renderAppearance(c) {
  const v = c.disp.visual;
  const counts = appearanceCounts(v.charClass);
  const fieldset = section("Appearance", "Options the character's class doesn't have are left out.");
  const row = grid(fieldset, "field-grid compact");
  for (const [key, label] of [["costume", "Costume"], ["skin", "Skin"], ["face", "Face"], ["head", "Head"], ["hair", "Hair style"]]) {
    if (counts[key] === 0) continue;
    row.appendChild(field(label, numberInput(v[key], (n) => (v[key] = n), { max: counts[key] - 1 })));
  }
  if (counts.hair > 0) {
    const color = document.createElement("input");
    color.type = "color";
    color.value = toHex(v.hairR, v.hairG, v.hairB);
    color.addEventListener("change", () => {
      [v.hairR, v.hairG, v.hairB] = [1, 3, 5].map((i) => parseInt(color.value.slice(i, i + 2), 16));
    });
    row.appendChild(field("Hair color", color));
  }
  for (const [key, label] of [["proportionX", "Proportion X"], ["proportionY", "Proportion Y"]]) {
    row.appendChild(field(label, numberInput(Number(v[key].toFixed(3)), (n) => (v[key] = n), { max: 1, step: "any" })));
  }
  return fieldset;
}

export function renderMessages(c) {
  const fieldset = section("Messages");
  const row = grid(fieldset);
  const add = (label, target, key, maxLength) => {
    const { text, language } = target[key];
    const area = document.createElement("textarea");
    area.rows = 3;
    area.maxLength = maxLength;
    area.value = text ?? "";
    if (language !== "latin1") {
      // The text encoder can't write Shift-JIS back.
      area.readOnly = true;
      area.title = "Japanese text can't be edited";
    }
    area.addEventListener("change", () => (target[key] = area.value));
    row.appendChild(field(label, area));
  };
  // Each fixed-size field also holds a 2-byte language mark and a terminator.
  add("Guild card comment", c.guildCard, "description", 0x6c - 3);
  add("Auto reply", c, "autoReply", 0xac - 3);
  add("Info board", c, "infoBoard", 0xac - 3);
  return fieldset;
}
