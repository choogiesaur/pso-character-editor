// An "Export …" / "Import …" button pair with its hint and error message.

import { downloadBytes } from "./download.js";

function button(text, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "secondary";
  b.textContent = text;
  b.addEventListener("click", onClick);
  return b;
}

export const displayName = (character) => character.name.text || "(unnamed)";
export const fileSafeName = (character) => (character.name.text ?? "").replace(/[^\w.-]+/g, "_") || "character";

// options:
//   exportLabel, importLabel, hint
//   filename            suggested name; its extension filters the file picker
//   canExport, canImport
//   exportFile()        returns the file's bytes
//   confirmText(bytes, name)  the question to ask before importing, or null to
//                       skip it; throws if the file can't be used
//   importFile(bytes)
//   onImported()        re-renders the page
export function transferRow(options) {
  const { exportLabel, importLabel, hint, filename, canExport = true, canImport = true } = options;
  const error = document.createElement("p");
  error.className = "error";
  error.setAttribute("role", "alert");

  const exportButton = button(exportLabel, () => downloadBytes(options.exportFile(), filename));
  exportButton.disabled = !canExport;

  const input = document.createElement("input");
  input.type = "file";
  input.accept = filename.slice(filename.lastIndexOf("."));
  input.hidden = true;
  input.addEventListener("change", async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    error.textContent = "";
    const bytes = new Uint8Array(await file.arrayBuffer());
    let question;
    try {
      question = options.confirmText(bytes, file.name);
    } catch (e) {
      error.textContent = `Couldn't import ${file.name}: ${e.message}.`;
      return;
    }
    if (question !== null && !confirm(question)) return;
    options.importFile(bytes);
    options.onImported();
  });
  const importButton = button(importLabel, () => input.click());
  importButton.disabled = !canImport;

  const row = document.createElement("div");
  row.className = "slot-actions";
  row.append(exportButton, importButton, input);
  const hintEl = document.createElement("p");
  hintEl.className = "hint";
  hintEl.textContent = hint;

  const wrap = document.createElement("div");
  wrap.className = "transfer-row";
  wrap.append(row, hintEl, error);
  return wrap;
}
