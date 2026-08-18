import { GciFile, GciSystemFile, decryptGciCharacterData, encryptGciCharacterData, GciDataType } from "./gci.js";
import { GcCharacterFileView, CHARACTER_FILE_SIZE, VISUAL_A2_STAMP_HEX } from "./gcCharacter.js";

export function seedFromSystemFile(systemGciBytes) {
  const sysGci = new GciFile(systemGciBytes);
  if (sysGci.dataType !== GciDataType.SYSTEM) {
    throw new Error("this does not look like a PSO GC system file (unexpected data size)");
  }
  const sys = new GciSystemFile(sysGci.dataSection);
  return sys.round1Seed;
}

export function openGciCharacterFile(characterGciBytes, round1Seed, options = {}) {
  const gci = new GciFile(characterGciBytes);
  if (gci.dataType !== GciDataType.CHARACTER) {
    throw new Error(
      gci.dataType === GciDataType.EP3_CHARACTER
        ? "Episode III character files are not yet supported by this editor"
        : "this does not look like a PSO GC Episode I & II character file"
    );
  }
  const decryptedData = decryptGciCharacterData(gci.dataSection, round1Seed, options);
  const characterFile = new GcCharacterFileView(decryptedData);

  // Real save files can carry inert leftover item bytes past numItems (see
  // InventoryView.discardStaleSlotsBeyondCount) - clear those once here, at
  // load time, before anything in the UI has a chance to read `.present`
  // and treat them as real items.
  for (const c of characterFile.characters) {
    if (c.isEmpty) continue;
    c.inventory.discardStaleSlotsBeyondCount();
    c.bank.discardStaleSlotsBeyondCount();
  }

  return { gci, decryptedData, round1Seed, characterFile };
}

// Re-encrypts `decryptedData` (which may have been edited in place via the
// GcCharacterFileView returned by openGciCharacterFile) and writes it back
// into a fresh copy of the original .gci file, with the container-level
// checksum recomputed.
export function saveGciCharacterFile({ gci, decryptedData, round1Seed }, options = {}) {
  const newFileBytes = gci.raw.slice();
  const newGci = new GciFile(newFileBytes);

  const characterFile = new GcCharacterFileView(decryptedData);
  for (const c of characterFile.characters) {
    if (c.isEmpty) continue;
    c.disp.visual.unknownA2Hex = VISUAL_A2_STAMP_HEX;
  }

  const encrypted = encryptGciCharacterData(decryptedData, round1Seed, options);
  newGci.setDataSection(encrypted);
  newGci.recomputeChecksum();

  return newFileBytes;
}

export { CHARACTER_FILE_SIZE };
