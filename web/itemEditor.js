// Unified "Edit item" dialog: a searchable, category-grouped picker to
// change what an inventory/bank slot holds, plus category-specific detail
// fields (grind/percentages/custom name for weapons, DEF/EVP/slots for
// armor & shields, modifier for units, stack count for tools, full stats
// for mags) for whatever's currently selected.
import { categoryForIdentifier, CATEGORIES, CATEGORY_LABELS, decoratedItemName, ambiguousNameHexes, ambiguousNameSuffix, isGcExclusive } from "./itemSearch.js";
import { checkboxField } from "./dialogFields.js";
import { buildMagSection } from "./magEditor.js";
import { buildWeaponSection, buildArmorOrShieldSection, buildUnitSection, buildToolSection, buildTechDiskSection } from "./itemDetailSections.js";
import { applyItemDefaults, isStackableTool, itemStats, setQuantity } from "../src/itemDefaults.js";
import { MagStatsView, DcMagStatsView } from "../src/magStats.js";
import {
  WeaponDetailsView,
  ArmorOrShieldDetailsView,
  UnitDetailsView,
  ToolDetailsView,
  TechDiskDetailsView,
  techDiskDescription,
  isSRankWeaponType,
  maxToolStackSize,
  TECHNIQUE_NAMES,
} from "../src/itemDetails.js";

const RESULTS_PER_GROUP = 100;

// Tech disks all share one generic "<TECH-DISK>" raw-table entry (030200 -
// see categoryForIdentifier), so there's nothing meaningful to pick by hex
// alone - the picker instead offers one synthetic entry per technique,
// keyed by this prefix + the technique index (see selectItem below), and
// setting the technique on selection so what gets added is immediately a
// real, correctly-named disk rather than a blank one needing a follow-up
// edit. Level always starts at 1 - "Edit item" already covers changing it.
const TECH_DISK_HEX_PREFIX = "techdisk:";

// `gcItemStats` is the table from src/itemDefaults.js. It describes GameCube
// items only, so nothing uses it when `isDc` is set.
export function openItemEditor(slot, itemNames, dcItemNames, onSaved, isDc = false, gcItemStats = null) {
  // The picker below always searches the GC catalog regardless of platform
  // (see loadDcItemNames' own comment - DC has no structured item picker of
  // its own yet), but the *current* item already in the slot needs its name
  // looked up in whichever catalog actually matches its raw on-disk
  // identifier - DC's real catalog has diverged from GC's in places (e.g.
  // "Hit Material" only exists pre-GC, which shifts every Material hex
  // after it), so a DC item's hex can collide with an unrelated GC entry.
  const currentItemNames = isDc ? dcItemNames : itemNames;
  const ambiguousHexes = ambiguousNameHexes(itemNames);

  // Picking an item writes to the slot right away, so closing the dialog
  // without saving (Cancel or Escape) has to put everything back.
  const saveBytes = slot.buf.bytes;
  const originalBytes = saveBytes.slice();
  let saved = false;

  const dialog = document.createElement("dialog");
  dialog.className = "item-dialog";

  const form = document.createElement("form");
  form.method = "dialog";

  const h2 = document.createElement("h2");
  h2.textContent = "Edit item";
  form.appendChild(h2);

  const currentNameEl = document.createElement("p");
  currentNameEl.className = "item-dialog-current";
  form.appendChild(currentNameEl);

  // ---------- picker ----------
  const pickerFieldset = document.createElement("fieldset");
  const pickerLegend = document.createElement("legend");
  pickerLegend.textContent = "Change item";
  pickerFieldset.appendChild(pickerLegend);

  const searchInput = document.createElement("input");
  searchInput.type = "text";
  searchInput.className = "item-picker-search";
  searchInput.placeholder = "Search item name…";
  pickerFieldset.appendChild(searchInput);

  let activeCategory = "all";
  const tabsEl = document.createElement("div");
  tabsEl.className = "item-category-tabs";
  for (const cat of ["all", ...CATEGORIES]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "item-category-tab" + (cat === "all" ? " active" : "");
    btn.textContent = cat === "all" ? "All" : CATEGORY_LABELS[cat];
    btn.addEventListener("click", () => {
      activeCategory = cat;
      tabsEl.querySelectorAll(".item-category-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderResults();
    });
    tabsEl.appendChild(btn);
  }
  pickerFieldset.appendChild(tabsEl);

  const resultsEl = document.createElement("div");
  resultsEl.className = "item-picker-results";
  pickerFieldset.appendChild(resultsEl);

  function renderResults() {
    const q = searchInput.value.trim().toLowerCase();
    resultsEl.innerHTML = "";
    const grouped = new Map();
    const seenSRankFamilies = new Set();
    for (const [hex, name] of itemNames) {
      const cat = categoryForIdentifier(hex);
      if (!cat) continue;
      if (activeCategory !== "all" && cat !== activeCategory) continue;
      if (q && !name.toLowerCase().includes(q)) continue;
      // S-rank weapons: the raw name table has one row per special-ability
      // ID (17 of them) sharing the same base name, since that 3rd byte
      // isn't a distinct item for these - the special ability has its own
      // dropdown in the weapon detail section instead. Collapse to one
      // picker entry per weapon family (picking special-ability 0, "none",
      // as the representative), or every "TWIN" etc. would be listed 17x.
      const isSRank = cat === "weapon" && isSRankWeaponType(parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16));
      if (isSRank) {
        const family = hex.slice(0, 4);
        if (seenSRankFamilies.has(family)) continue;
        seenSRankFamilies.add(family);
      }
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat).push([hex, name, isSRank]);
    }
    if (activeCategory === "all" || activeCategory === "techDisk") {
      TECHNIQUE_NAMES.forEach((name, technique) => {
        if (q && !name.toLowerCase().includes(q)) return;
        if (!grouped.has("techDisk")) grouped.set("techDisk", []);
        grouped.get("techDisk").push([`${TECH_DISK_HEX_PREFIX}${technique}`, name, false]);
      });
    }
    if (grouped.size === 0) {
      const empty = document.createElement("p");
      empty.className = "item-picker-empty";
      empty.textContent = "No matching items.";
      resultsEl.appendChild(empty);
      return;
    }
    for (const cat of CATEGORIES) {
      const items = grouped.get(cat);
      if (!items || items.length === 0) continue;
      items.sort((a, b) => a[1].localeCompare(b[1]));
      // The per-group cap exists to keep the "All" view from dumping
      // hundreds of rows at once - once the user has filtered down to one
      // category tab, that's no longer a risk, so show every match.
      const cap = activeCategory === "all" ? RESULTS_PER_GROUP : items.length;
      const header = document.createElement("p");
      header.className = "item-picker-group-header";
      header.textContent = `${CATEGORY_LABELS[cat]} (${items.length}${items.length > cap ? `, showing ${cap}` : ""})`;
      resultsEl.appendChild(header);
      for (const [hex, name, isSRank] of items.slice(0, cap)) {
        const row = document.createElement("div");
        row.className = "item-picker-result";
        row.textContent = labelWithDisambiguator(hex, decoratedItemName(name, { isSRank }), isSRank);
        row.addEventListener("click", () => selectItem(hex));
        resultsEl.appendChild(row);
      }
    }
  }
  searchInput.addEventListener("input", renderResults);
  renderResults();

  form.appendChild(pickerFieldset);

  // ---------- details ----------
  const detailsContainer = document.createElement("div");
  form.appendChild(detailsContainer);

  let currentSection = null; // { element, commit } | null

  // AGITO, Barrier, and several other real items share their display name
  // with other catalog entries and have no other field to tell them apart
  // (see ambiguousNameHexes) - append the item's own hex ID in that case, so
  // "Current item" doesn't quietly claim to be one thing when it might be
  // any of several. S-rank weapons get a real disambiguator instead (their
  // player-set custom name), so they're excluded from ambiguousHexes and
  // this suffix never doubles up with that.
  //
  // Also marks items that don't exist on DC (dcItemNames may still be null
  // if it hasn't finished loading yet - skip the marker rather than wait) -
  // see isGcExclusive for the caveat about items that exist on both
  // platforms under different hex IDs. S-rank weapons are always marked
  // GC-only regardless of what isGcExclusive says about their specific hex:
  // the picker's family dedup always represents an S-rank family by its
  // ordinary (subtype 0x00) row, which happens to be a ordinary weapon kind
  // that legitimately exists on DC too (e.g. 007C00 "TWIN") - but the S-rank
  // *customization mechanic* this entry actually exists to offer (custom
  // name, special-ability list) doesn't exist on DC at all, confirmed
  // against DC's own item table: it has zero S-rank subtype rows
  // (0x01-0x10) for any weapon-type family, only ordinary 0x00 ones.
  function labelWithDisambiguator(hex, name, isSRank = false) {
    let label = ambiguousHexes.has(hex) ? `${name}${ambiguousNameSuffix(hex)}` : name;
    // Tech disks are synthetic picker entries (see TECH_DISK_HEX_PREFIX),
    // not real hex IDs - isGcExclusive would misread them as unrecognized-
    // on-DC, when every technique is actually available on both platforms.
    const isTechDisk = hex.startsWith(TECH_DISK_HEX_PREFIX);
    const gcOnly = !isTechDisk && (isSRank || (dcItemNames && isGcExclusive(hex, dcItemNames)));
    if (gcOnly) label += " (GC only)";
    return label;
  }

  function renderDetails() {
    const hex = slot.data.primaryIdentifierHex;
    const baseName = currentItemNames?.get(hex) ?? `(unrecognized: ${hex})`;
    currentNameEl.textContent = `Current item: ${labelWithDisambiguator(hex, baseName)}`;
    detailsContainer.innerHTML = "";
    currentSection = null;

    const bytes = slot.data.buf.bytes;
    const offset = slot.data.o;
    const category = slot.data.category;
    const stats = isDc ? null : itemStats(gcItemStats, slot.data);

    if (category === 0x00) {
      const weapon = new WeaponDetailsView(bytes, offset);
      const decorated = decoratedItemName(baseName, { isSRank: weapon.isSRank, customName: weapon.customName });
      currentNameEl.textContent = `Current item: ${labelWithDisambiguator(hex, decorated, weapon.isSRank)}`;
      currentSection = buildWeaponSection(weapon, stats);
    } else if (category === 0x01) {
      const subtype = slot.data.buf.u8(offset + 1);
      currentSection = subtype === 0x03 ? buildUnitSection(new UnitDetailsView(bytes, offset), stats) : buildArmorOrShieldSection(new ArmorOrShieldDetailsView(bytes, offset), stats);
    } else if (category === 0x02) {
      currentSection = buildMagSection(isDc ? new DcMagStatsView(bytes, offset) : new MagStatsView(bytes, offset));
    } else if (category === 0x03 && slot.data.isTechDisk) {
      const techDisk = new TechDiskDetailsView(bytes, offset);
      currentNameEl.textContent = `Current item: ${techDiskDescription(techDisk)}`;
      currentSection = buildTechDiskSection(techDisk);
    } else if (category === 0x03 && !isDc && isStackableTool(slot.data)) {
      const stack = {
        get stackCount() { return slot.amount; },
        set stackCount(v) { if (v !== slot.amount) setQuantity(slot, v); },
      };
      currentSection = buildToolSection(stack, maxToolStackSize(slot.data.type));
    } else if (category === 0x03) {
      currentSection = buildToolSection(new ToolDetailsView(bytes, offset));
    } else {
      const note = document.createElement("p");
      note.className = "hint";
      note.textContent = "No editable details for this item type.";
      detailsContainer.appendChild(note);
      return;
    }
    detailsContainer.appendChild(currentSection.element);
    if (slot.data.canBeWrapped && !(isDc && category === 0x02)) addWrappedField(currentSection);
  }

  function addWrappedField(section) {
    const wrappedField = checkboxField("Gift-wrapped", slot.data.isWrapped);
    const input = wrappedField.querySelector("input");
    if (slot.equipped && !input.checked) {
      input.disabled = true;
      wrappedField.title = "Unequip the item to wrap it";
    }
    section.element.querySelector(".field-grid").appendChild(wrappedField);
    const { commit } = section;
    section.commit = () => {
      commit();
      slot.data.isWrapped = input.checked;
    };
  }

  function selectItem(hex) {
    if (hex.startsWith(TECH_DISK_HEX_PREFIX)) {
      const technique = Number(hex.slice(TECH_DISK_HEX_PREFIX.length));
      slot.data.setItemByPrimaryIdentifier("030200");
      new TechDiskDetailsView(slot.data.buf.bytes, slot.data.o).technique = technique;
    } else {
      slot.data.setItemByPrimaryIdentifier(hex);
    }
    if (!isDc) applyItemDefaults(gcItemStats, slot);
    slot.present = true;
    renderDetails();
  }

  renderDetails();

  // ---------- buttons ----------
  const buttonRow = document.createElement("div");
  buttonRow.className = "dialog-buttons";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "secondary";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", () => dialog.close());
  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.textContent = "Save";
  buttonRow.append(cancelBtn, saveBtn);
  form.appendChild(buttonRow);

  const errorEl = document.createElement("p");
  errorEl.className = "error";
  form.appendChild(errorEl);

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    try {
      if (currentSection) currentSection.commit();
    } catch (err) {
      errorEl.textContent = err.message;
      return;
    }
    saved = true;
    dialog.close();
    onSaved();
  });

  dialog.addEventListener("close", () => {
    if (!saved) saveBytes.set(originalBytes);
    dialog.remove();
  });

  dialog.appendChild(form);
  document.body.appendChild(dialog);
  dialog.showModal();
}
