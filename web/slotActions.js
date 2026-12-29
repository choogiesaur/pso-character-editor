// The "Export character" / "Import character" row under the character tabs,
// shared by both editor pages.

import { exportCharacter, importCharacter, readCharacterFile, SLOT_FILE_EXTENSION } from "../src/characterSlot.js";

function button(text, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "secondary";
  b.textContent = text;
  b.addEventListener("click", onClick);
  return b;
}

const displayName = (character) => character.name.text || "(unnamed)";

// `download(bytes, filename)` saves a file; `onImported()` re-renders the page
// after the slot's contents have been replaced.
export function renderSlotActions(container, { game, character, slot, download, onImported }) {
  const error = document.createElement("p");
  error.className = "error";
  error.setAttribute("role", "alert");

  const exportButton = button("Export character", () => {
    const safeName = (character.name.text ?? "").replace(/[^\w.-]+/g, "_") || "character";
    download(exportCharacter(game, character), `${safeName}-slot${slot + 1}${SLOT_FILE_EXTENSION}`);
  });
  exportButton.disabled = character.isEmpty;

  const input = document.createElement("input");
  input.type = "file";
  input.accept = SLOT_FILE_EXTENSION;
  input.hidden = true;
  input.addEventListener("change", async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    error.textContent = "";
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      readCharacterFile(game, bytes);
    } catch (e) {
      error.textContent = `Couldn't import ${file.name}: ${e.message}.`;
      return;
    }
    if (!character.isEmpty && !confirm(`Replace ${displayName(character)} in slot ${slot + 1} with the character in "${file.name}"?`)) return;
    importCharacter(game, character, bytes);
    onImported();
  });

  const row = document.createElement("div");
  row.className = "slot-actions";
  row.append(exportButton, button(`Import into slot ${slot + 1}`, () => input.click()), input);
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent =
    "Exported files are complete copies, including the guild card number and any saved network login, so be careful who you share them with.";
  container.replaceChildren(row, hint, error);
}
