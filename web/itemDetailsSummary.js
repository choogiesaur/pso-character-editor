// Short, human-readable summaries of an item's instance-specific data (the
// same fields the "Edit item…" dialog exposes as controls - see
// itemDetailSections.js), for the inventory/bank table row. Replaces a raw
// data1/data2 hex pair that meant nothing without opening the dialog.
//
// Style: every value is its own comma-separated entry ("DEF +48, EVP +4",
// never "DEF+48/EVP+4") with a space between a label and its value.
import { WeaponDetailsView, UNSEAL_KILLS, ArmorOrShieldDetailsView, UnitDetailsView } from "../src/itemDetails.js";
import { MagStatsView, DcMagStatsView } from "../src/magStats.js";
import { PHOTON_BLAST_NAMES } from "./magEditor.js";

const PERCENTAGE_LABELS = { native: "Native", aBeast: "A.Beast", machine: "Machine", dark: "Dark", hit: "Hit" };

function signed(n) {
  return n > 0 ? `+${n}` : String(n);
}

function labeled(label, value) {
  return `${label} ${value}`;
}

function describeWeapon(bytes, offset) {
  const weapon = new WeaponDetailsView(bytes, offset);
  const parts = [];
  if (weapon.grind > 0) parts.push(`+${weapon.grind}`);

  if (weapon.isSRank) {
    if (weapon.sRankSpecialName) parts.push(weapon.sRankSpecialName);
    return parts.join(", ");
  }

  // Untekked weapons are marked next to their name instead (see app.js).
  if (weapon.specialName) parts.push(weapon.specialName);

  const pct = weapon.percentages;
  for (const key of Object.keys(PERCENTAGE_LABELS)) {
    if (pct[key] !== 0) parts.push(labeled(PERCENTAGE_LABELS[key], `${signed(pct[key])}%`));
  }
  if (weapon.killCount !== null) {
    const target = weapon.isSealedJSword ? ` / ${UNSEAL_KILLS}${weapon.killCount >= UNSEAL_KILLS ? " (ready to unseal)" : ""}` : "";
    parts.push(labeled("Kills", `${weapon.killCount}${target}`));
  }

  return parts.join(", ");
}

function describeArmorShieldOrUnit(bytes, offset, type) {
  if (type === 0x03) {
    const unit = new UnitDetailsView(bytes, offset);
    const parts = [];
    if (unit.modifier !== 0) parts.push(labeled("Modifier", signed(unit.modifier)));
    return parts.join(", ");
  }

  const armorOrShield = new ArmorOrShieldDetailsView(bytes, offset);
  const parts = [];
  if (!armorOrShield.isShield && armorOrShield.slots > 0) {
    parts.push(`${armorOrShield.slots} slot${armorOrShield.slots === 1 ? "" : "s"}`);
  }
  if (armorOrShield.defenseBonus !== 0) parts.push(labeled("DEF", signed(armorOrShield.defenseBonus)));
  if (armorOrShield.evasionBonus !== 0) parts.push(labeled("EVP", signed(armorOrShield.evasionBonus)));
  return parts.join(", ");
}

function formatMagStat(raw) {
  return (raw / 100).toFixed(2).replace(/\.00$/, "");
}

function describeMag(bytes, offset, isDc) {
  const mag = isDc ? new DcMagStatsView(bytes, offset) : new MagStatsView(bytes, offset);
  const parts = [
    `Lv.${mag.level}`,
    labeled("DEF", formatMagStat(mag.defRaw)),
    labeled("POW", formatMagStat(mag.powRaw)),
    labeled("DEX", formatMagStat(mag.dexRaw)),
    labeled("MIND", formatMagStat(mag.mindRaw)),
    labeled("Sync", `${mag.synchro}%`),
    labeled("IQ", mag.iq),
  ];
  const pbNames = mag.photonBlasts.filter((i) => i !== null).map((i) => PHOTON_BLAST_NAMES[i]);
  parts.push(...pbNames);
  return parts.join(", ");
}

// Tools (including tech disks, whose technique/level already show in the
// Item column via techDiskDescription) and meseta (whose amount already
// shows in the Meseta column) have nothing further to add here.
export function describeItemDetails(slot, isDc = false) {
  if (!slot.present) return "";
  const bytes = slot.data.buf.bytes;
  const offset = slot.data.o;
  switch (slot.data.category) {
    case 0x00:
      return describeWeapon(bytes, offset);
    case 0x01:
      return describeArmorShieldOrUnit(bytes, offset, slot.data.type);
    case 0x02:
      return describeMag(bytes, offset, isDc);
    default:
      return "";
  }
}
