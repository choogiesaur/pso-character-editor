// Builds a committable Episode III test fixture from a real save.
//
// The real capture carries account credentials, the player's own handle, a
// free-text auto-reply, and - the reason this matters most - another player's
// name and Guild Card number in the recent-opponents list. Every one of those
// is replaced with a placeholder here; everything the tests actually exercise
// (the card collection, decks, battle levels, struct geometry) is left exactly
// as captured, so the fixture stays a real save rather than a synthetic one.
//
// Usage:
//   node tools/scrub-ep3-fixture.mjs <system.gci> <character.gci> <out.gci>

import { readFileSync, writeFileSync } from "node:fs";
import { GciFile, GciSystemFile, decryptGciCharacterData, encryptGciCharacterData } from "../src/gci.js";
import { Ep3CharacterFileView, CHARACTER_SIZE, NUM_CHARACTER_SLOTS } from "../src/ep3Character.js";
import { encodeMarked, encodeAscii } from "../src/text.js";

const [sysPath, charPath, outPath] = process.argv.slice(2);
if (!sysPath || !charPath || !outPath) {
  console.error("Usage: node tools/scrub-ep3-fixture.mjs <system.gci> <character.gci> <out.gci>");
  process.exit(1);
}

const CHARACTERS_OFFSET = 4;
const CHAR_OFF = {
  ppp_username: 0x0434,
  ppp_password: 0x0450,
  guild_card: 0x08cc,
  symbol_chats: 0x095c,
  chat_shortcuts: 0x0d7c, // through 0x140C
  auto_reply: 0x140c,
  info_board: 0x14b8,
  ep3_config: 0x1658,
};
const CFG_OFF = {
  rank_text: 0x0000,
  recent_human_opponents: 0x2128,
  // A second copy of the player's visual config, name included, that the game
  // keeps to restore appearance - so the handle survives here even after the
  // main disp.visual.name is replaced.
  backup_visual: 0x2274,
};
const GC_OFF = { guild_card_number: 4, name: 8, description: 0x20 };

const seed = new GciSystemFile(new GciFile(new Uint8Array(readFileSync(sysPath))).dataSection).round1Seed;
const gci = new GciFile(new Uint8Array(readFileSync(charPath)));
const plain = decryptGciCharacterData(gci.dataSection, seed);
const file = new Ep3CharacterFileView(plain);
const dv = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);

// Account-level identifiers.
file.serialNumber = "00000000";
file.accessKey = "000000000000";
file.password = "password";

for (let slot = 0; slot < NUM_CHARACTER_SLOTS; slot++) {
  const c = file.character(slot);
  if (c.isEmpty) continue;
  const base = CHARACTERS_OFFSET + slot * CHARACTER_SIZE;
  const cfg = base + CHAR_OFF.ep3_config;
  const placeholder = `TestHero${slot + 1}`;

  c.name = placeholder;
  plain.set(encodeAscii(placeholder, 0x18), base + CHAR_OFF.guild_card + GC_OFF.name);
  dv.setUint32(base + CHAR_OFF.guild_card + GC_OFF.guild_card_number, 12345678, false);
  plain.fill(0, base + CHAR_OFF.guild_card + GC_OFF.description, base + CHAR_OFF.guild_card + GC_OFF.description + 0x6c);

  // Free-text fields the player typed.
  plain.set(encodeMarked("", 0xac, "latin1"), base + CHAR_OFF.auto_reply);
  plain.set(encodeMarked("", 0xac, "latin1"), base + CHAR_OFF.info_board);
  plain.set(encodeMarked("", 12, "latin1"), cfg + CFG_OFF.rank_text);
  plain.fill(0, base + CHAR_OFF.ppp_username, base + CHAR_OFF.ppp_username + 0x1c);
  plain.fill(0, base + CHAR_OFF.ppp_password, base + CHAR_OFF.ppp_password + 0x10);

  // The auto-reply text is also mirrored into the chat-shortcut list, and
  // symbol chats can carry typed labels - both are player-authored free text.
  plain.fill(0, base + CHAR_OFF.symbol_chats, base + CHAR_OFF.auto_reply);

  // Other people's names and Guild Card numbers.
  plain.fill(0, cfg + CFG_OFF.recent_human_opponents, cfg + CFG_OFF.recent_human_opponents + 10 * 0x1c);

  // backup_visual holds another copy of the name.
  plain.set(encodeMarked(placeholder, 0x10, "latin1"), cfg + CFG_OFF.backup_visual);
}

// encryptGciCharacterData rewrites the file's own CRC-32 over the whole
// struct, so the scrubbed result verifies exactly like a real save.
const reEncrypted = encryptGciCharacterData(plain, seed);
gci.setDataSection(reEncrypted);
gci.recomputeChecksum();
writeFileSync(outPath, gci.raw);
console.log(`wrote ${outPath} (GCI header checksum ok: ${gci.checksumCorrect})`);
