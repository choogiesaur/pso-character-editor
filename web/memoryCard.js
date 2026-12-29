// Whole-memory-card support shared by both editor pages: scanning a dropped
// .raw image for the page's kind of save, and picking between several.

import { isMemoryCardImage } from "../src/gcMemoryCard.js";
import { findPsoSaves } from "../src/gcCardSaves.js";
import { GciDataType } from "../src/gci.js";

const REGIONS = { E: "USA", J: "Japan", P: "Europe" };

// Null if `bytes` isn't a memory card image. Otherwise the saves of type
// `wantedType` on it, plus what's needed to explain an empty result.
export function scanMemoryCard(bytes, wantedType) {
  if (!isMemoryCardImage(bytes)) return null;
  const { saves, unreadable } = findPsoSaves(bytes);
  return {
    imageBytes: bytes,
    wantedType,
    saves: saves.filter((s) => s.dataType === wantedType),
    hasOtherEpisode: saves.some((s) => s.dataType !== wantedType),
    unreadable,
    selected: 0,
  };
}

function saveLabel({ filename, gameId }) {
  return `${filename} (${REGIONS[gameId[3]] ?? gameId})`;
}

export function describeMemoryCard(card) {
  if (card.saves.length === 0) return "GameCube memory card — no matching PSO save found";
  if (card.saves.length > 1) return `GameCube memory card — ${card.saves.length} PSO saves found`;
  return `GameCube memory card — found ${saveLabel(card.saves[0])}`;
}

export function noSaveMessage(card) {
  if (card.unreadable.length > 0) {
    const { filename, reason } = card.unreadable[0];
    return `${filename} is on this memory card but couldn't be read (${reason}). The card image may be damaged.`;
  }
  const isEp3 = card.wantedType === GciDataType.EP3_CHARACTER;
  if (card.hasOtherEpisode) {
    return isEp3
      ? "This memory card has an Episode I & II save but no Episode III one — open it in the Episode I & II editor instead."
      : "This memory card has an Episode III save but no Episode I & II one — open it in the Episode III editor instead.";
  }
  return `No ${isEp3 ? "Episode III" : "Episode I & II"} character file was found on this memory card.`;
}

// A dropdown for choosing between saves, or null when there's no choice.
export function memoryCardPicker(card, onChange) {
  if (card.saves.length < 2) return null;
  const select = document.createElement("select");
  select.setAttribute("aria-label", "Save to edit");
  card.saves.forEach((save, i) => select.add(new Option(saveLabel(save), i)));
  select.value = card.selected;
  select.addEventListener("change", () => {
    if (!confirm("Switch to a different save? Any edits you haven't downloaded yet will be lost.")) {
      select.value = card.selected;
      return;
    }
    card.selected = Number(select.value);
    onChange();
  });
  return select;
}

// "MemoryCardA.USA.raw" -> "MemoryCardA.USA-edited.raw"
export function editedCardName(name) {
  return name.replace(/(\.\w+)?$/, "-edited$1");
}
