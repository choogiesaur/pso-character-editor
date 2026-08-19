// Dreamcast PSO guild card file (PSO______GCD) - the address book of other
// players' guild cards, stored as a separate VMU file alongside the character
// save (PSO______SYS).
//
// It uses the same cipher as the character save but a different geometry, and
// getting that geometry wrong makes it look undecryptable even with the right
// seed:
//
//   - The VMU file's data section is 0x3314 bytes, but only the first 0x3214
//     are encrypted. The trailing 0x100 bytes (event_flags) are plaintext -
//     which is why a raw dump of the file ends in a long run of zeroes.
//   - The round-2 seed therefore sits at 0x3210, not at the end of the data
//     section, and the shuffle's untouched tail is the 20 bytes at 0x3200.
//   - The stored CRC-32 covers only the first 0x1550 bytes, not the whole
//     encrypted section. 0x1550 is the *character* struct's size: the game
//     reuses the character file's checksum routine here without adjusting the
//     length. psotool calls this a copy&paste bug and it matches what these
//     files actually contain.
//
// Layout confirmed against two independent sources and verified against real
// saves: newserv's PSODCV1V2GuildCardFile (src/SaveFileFormats.hh) and
// psotool's guess_size()/check_crc() (https://github.com/p1pkin/psotool).
//
// V2 checksums 0x16fc bytes instead of 0x1550 - again the character struct's
// size, which is larger in V2 - so the version has to be known before the
// checksum can be verified. Both are stated in the VMS short description:
// "PSO/GUILD_CARD" for V1, "PSOV2/GUILD_CARD" for V2. V2 also names the file
// PSO______2GC on the VMU rather than PSO______GCD. Both confirmed on a real
// V2 card, whose character file's data section is 5884 = 0x16fc bytes.
//
// The round-1 seed is the same console serial number the character save uses,
// so nothing here is a second secret to find. Recovery works the same way as
// src/dcSeedRecovery.js and inherits its property that the byte-shuffle seed
// is never needed: the shuffle table is solved from the data.

import { BufferView, crc32 } from "./binary.js";
import { PSOV2Encryption, ShuffleTables, decryptFixedSizeSection } from "./encryption.js";
import { cascadeRound1Seeds } from "./dcSeedRecovery.js";
import { DcGuildCardView } from "./dcCharacter.js";
import { CHAR_CLASS_NAMES, SECTION_ID_NAMES } from "./gcCharacter.js";

export const FILE_SIZE = 0x3314;
export const ENCRYPTED_SIZE = 0x3214;
export const CHECKSUM_LENGTH_V1 = 0x1550;
export const CHECKSUM_LENGTH_V2 = 0x16fc;
export const NUM_ENTRIES = 100;
export const ENTRY_SIZE = 0x80;

const OFF = {
  checksum: 0,
  entries: 4,
  music_volume: 0x3204,
  sound_volume: 0x3206,
  language: 0x3207,
  server_time_delta_frames: 0x3208,
  creation_timestamp: 0x320c,
  round2_seed: 0x3210,
  event_flags: 0x3214,
};

if (OFF.entries + NUM_ENTRIES * ENTRY_SIZE !== OFF.music_volume) {
  throw new Error("guild card entry array no longer lines up with the settings that follow it");
}

// PSO writes the time as seconds since the Unix epoch, like the character save.
const LANGUAGE_NAMES = ["Japanese", "English", "German", "French", "Spanish"];

// Dreamcast save timestamps count from 1950-01-01, the console RTC's own epoch,
// not from the Unix epoch - reading them as Unix time puts every save 20 years
// late. Confirmed three ways against real files: saves made in an emulator come
// out at the current date rather than 2046; one real console's saves come out
// in 2007 rather than an impossible 2027; and two saves land exactly on
// 1998-11-27, the date a Dreamcast's clock defaults to when its battery has
// gone flat.
export const DC_EPOCH_UNIX_SECONDS = -631152000;

export function dcTimestampToDate(timestamp) {
  return new Date((timestamp + DC_EPOCH_UNIX_SECONDS) * 1000);
}

// True for a V2 file, given a VMS short or long description. V1 files start
// "PSO/", V2 files "PSOV2/" - so testing for a literal "PSO2" prefix (an easy
// guess) never matches anything.
export function isV2Description(description) {
  return typeof description === "string" && description.startsWith("PSOV2/");
}

function toWords(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const words = new Uint32Array(bytes.length >>> 2);
  for (let i = 0; i < words.length; i++) words[i] = dv.getUint32(i * 4, true);
  return words;
}

// Solves the shuffle's reverse table for a known round-1 seed, the same way
// src/dcSeedRecovery.js does for the character save: wherever a plaintext word
// is zero the unshuffled byte must equal K1 - K2, which says where that source
// index lands. Kept here rather than reused from there because that module
// verifies its answer with a checksum over the whole section, which is exactly
// what this file does differently.
function solveShuffleTables(dataSection, round1Seed) {
  const size = dataSection.length;
  const blocks = Math.floor(size / 0x100);
  const seedWord = (size >>> 2) - 1;
  const words = toWords(dataSection);

  const k1 = new PSOV2Encryption(round1Seed);
  const keys1 = new Uint32Array(words.length);
  for (let w = 0; w < keys1.length; w++) keys1[w] = k1.next();
  const round2Seed = (keys1[seedWord] - words[seedWord]) >>> 0;
  const k2 = new PSOV2Encryption(round2Seed);
  const keys2 = new Uint32Array(seedWord);
  for (let w = 0; w < seedWord; w++) keys2[w] = k2.next();

  const shuffledLength = blocks * 0x100;
  const expected = new Uint8Array(shuffledLength);
  const ev = new DataView(expected.buffer);
  for (let w = 0; w < shuffledLength >> 2; w++) ev.setUint32(w * 4, (keys1[w] - keys2[w]) >>> 0, true);

  const reverse = new Uint8Array(0x100);
  for (let z = 0; z < 0x100; z++) {
    let bestDest = 0;
    let best = -1;
    for (let p = 0; p < 0x100; p++) {
      let hits = 0;
      for (let b = 0; b < blocks; b++) if (dataSection[b * 0x100 + z] === expected[b * 0x100 + p]) hits++;
      if (hits > best) {
        best = hits;
        bestDest = p;
      }
    }
    reverse[z] = bestDest;
  }
  return ShuffleTables.fromReverse(reverse);
}

function checksumMatches(plain, checksumLength) {
  const dv = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  const stored = dv.getUint32(OFF.checksum, true);
  dv.setUint32(OFF.checksum, 0, true);
  const actual = crc32(plain.subarray(0, checksumLength));
  dv.setUint32(OFF.checksum, stored, true);
  return stored === actual;
}

function tryDecrypt(dataSection, round1Seed, checksumLength) {
  for (const tables of [solveShuffleTables(dataSection, round1Seed), new ShuffleTables(new PSOV2Encryption(round1Seed))]) {
    const plain = decryptFixedSizeSection(dataSection, round1Seed, false, { skipChecksum: true, shuffleTables: tables });
    if (checksumMatches(plain, checksumLength)) return { round1Seed, shuffleTables: tables, plain };
  }
  return null;
}

// Decrypts a guild card file's data section (the whole 0x3314 bytes as read
// from the .vms, or just the encrypted 0x3214 - either is accepted).
//
// `knownSeed` is the round-1 seed if you already have it, e.g. recovered from
// the character save on the same VMU. Without it the seed is recovered from
// this file alone, which works but leaves bit 31 undetermined: the guild card
// file's checksum covers too little of the section to distinguish the two
// values, and both decrypt to the same plaintext. That matters only if you
// want to report the console's serial number - decryption is unaffected.
//
// Returns { round1Seed, shuffleTables, plaintext, isV2 } or null. `plaintext`
// is the full file: the decrypted section followed by the trailing event flags
// exactly as they were stored.
export function decryptGuildCardFile(dataSection, { knownSeed = null, isV2 = false } = {}) {
  if (dataSection.length < ENCRYPTED_SIZE) return null;
  const encrypted = dataSection.subarray(0, ENCRYPTED_SIZE);
  const checksumLength = isV2 ? CHECKSUM_LENGTH_V2 : CHECKSUM_LENGTH_V1;

  let result = null;
  if (knownSeed !== null) {
    result = tryDecrypt(encrypted, knownSeed >>> 0, checksumLength);
  } else {
    for (const seed of cascadeRound1Seeds(encrypted).slice(0, 24)) {
      result = tryDecrypt(encrypted, seed, checksumLength);
      if (result) break;
    }
  }
  if (!result) return null;

  const plaintext = new Uint8Array(dataSection.length);
  plaintext.set(result.plain, 0);
  plaintext.set(dataSection.subarray(ENCRYPTED_SIZE), ENCRYPTED_SIZE);
  return { round1Seed: result.round1Seed, shuffleTables: result.shuffleTables, plaintext, isV2 };
}

// Reads a decrypted guild card file. Entry decoding reuses DcGuildCardView -
// the same struct the character save embeds for the player's own card.
export class DcGuildCardFileView {
  constructor(bytes) {
    this.buf = new BufferView(bytes);
    this.bytes = bytes;
  }

  get checksum() { return this.buf.u32(OFF.checksum, false); }
  get musicVolume() { return this.buf.i16(OFF.music_volume, false); }
  get soundVolume() { return this.buf.i8(OFF.sound_volume); }
  get language() { return this.buf.u8(OFF.language); }
  get languageName() { return LANGUAGE_NAMES[this.language] ?? `unknown(${this.language})`; }
  get serverTimeDeltaFrames() { return this.buf.u32(OFF.server_time_delta_frames, false) | 0; }
  get creationTimestamp() { return this.buf.u32(OFF.creation_timestamp, false); }
  get round2Seed() { return this.buf.u32(OFF.round2_seed, false); }

  get creationTime() {
    return this.creationTimestamp ? dcTimestampToDate(this.creationTimestamp).toISOString() : null;
  }

  get eventFlags() {
    return this.bytes.length >= FILE_SIZE ? this.bytes.subarray(OFF.event_flags, FILE_SIZE) : new Uint8Array(0);
  }

  entry(index) {
    return new DcGuildCardView(this.bytes, OFF.entries + index * ENTRY_SIZE);
  }

  // Every slot, in file order. Empty slots have present === false.
  get entries() {
    return Array.from({ length: NUM_ENTRIES }, (_, i) => this.entry(i));
  }

  get presentEntries() {
    return this.entries.filter((e) => e.present);
  }

  toJSON({ includeEmpty = false } = {}) {
    const entries = [];
    this.entries.forEach((e, index) => {
      if (!e.present && !includeEmpty) return;
      entries.push({
        index,
        ...e.toJSON(),
        sectionIdName: SECTION_ID_NAMES[e.sectionId] ?? `unknown(${e.sectionId})`,
        charClassName: CHAR_CLASS_NAMES[e.charClass] ?? `unknown(${e.charClass})`,
      });
    });
    return {
      checksum: this.checksum.toString(16),
      settings: {
        musicVolume: this.musicVolume,
        soundVolume: this.soundVolume,
        language: this.language,
        languageName: this.languageName,
        serverTimeDeltaFrames: this.serverTimeDeltaFrames,
        creationTimestamp: this.creationTimestamp,
        creationTime: this.creationTime,
      },
      numPresent: this.presentEntries.length,
      entries,
    };
  }
}
