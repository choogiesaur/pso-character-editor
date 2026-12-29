// Finds the PSO saves on a GameCube memory card image: every character file,
// each paired with the system file that supplies its encryption seed.
//
// A card can hold more than one pair (Episodes I & II next to Episode III, or
// two regions of the same game), so pairs are matched by actually decrypting:
// a system file belongs to a character file only if its seed makes the
// character data's checksum come out right.

import { GcMemoryCard } from "./gcMemoryCard.js";
import { GciFile, GciSystemFile, GciDataType, decryptGciCharacterData } from "./gci.js";

const SEGA_MAKER_ID = "8P";
const CHARACTER_TYPES = [GciDataType.CHARACTER, GciDataType.EP3_CHARACTER];

function decryptsWith(characterGci, seed) {
  try {
    decryptGciCharacterData(characterGci.dataSection, seed);
    return true;
  } catch {
    return false;
  }
}

// Returns { saves, unreadable }:
//   saves: [{ dataType, gameId, filename, bytes, seed }] - `bytes` is the
//     character file in .gci form; `seed` is null if no system file on the
//     card decrypts it.
//   unreadable: [{ filename, reason }] - PSO system/character files whose
//     blocks couldn't be followed.
export function findPsoSaves(imageBytes) {
  const systems = [];
  const characters = [];
  const unreadable = [];

  for (const file of new GcMemoryCard(imageBytes).files) {
    if (file.makerId !== SEGA_MAKER_ID) continue;
    let bytes;
    try {
      bytes = file.extract();
    } catch (e) {
      if (/SYSTEM|CHARACTER/.test(file.filename)) unreadable.push({ filename: file.filename, reason: e.message });
      continue;
    }
    let gci;
    try {
      gci = new GciFile(bytes);
    } catch {
      continue; // too small to be a PSO save
    }
    const found = { gameId: file.gameId, filename: file.filename, bytes, gci };
    if (gci.dataType === GciDataType.SYSTEM) systems.push(found);
    else if (CHARACTER_TYPES.includes(gci.dataType)) characters.push(found);
  }

  const saves = characters.map(({ gameId, filename, bytes, gci }) => {
    // The same game's system file first; it's nearly always the right one.
    const candidates = [...systems].sort((a, b) => (b.gameId === gameId) - (a.gameId === gameId));
    const match = candidates
      .map((s) => new GciSystemFile(s.gci.dataSection).round1Seed)
      .find((seed) => decryptsWith(gci, seed));
    return { dataType: gci.dataType, gameId, filename, bytes, seed: match ?? null };
  });

  return { saves, unreadable };
}

// A copy of the card image with one character file's contents replaced.
export function replaceSaveOnCard(imageBytes, { gameId, filename }, gciBytes) {
  const out = imageBytes.slice();
  new GcMemoryCard(out).writeFile({ gameId, filename }, gciBytes);
  return out;
}
