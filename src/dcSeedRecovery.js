// Recovers a Dreamcast save's encryption state from the ciphertext alone.
//
// The save cipher takes two independent 32-bit seeds: `seed[1]` seeds the
// byte-shuffle table and `seed[0]` seeds the round-1 keystream (the game reads
// both from a two-element array). Saves whose two values coincide decrypt with
// a single seed, which is the common case; saves where they differ cannot be
// decrypted by any single-seed search, because a 32-bit search only covers the
// diagonal of what is really a 64-bit space.
//
// Nothing here needs seed[1]: the shuffle table is solved from the data, so a
// save can be opened without the user knowing (or being able to know) either
// value. See tools/dc-seed-recovery/README.md for the full derivation.

import { PSOV2Encryption, ShuffleTables } from "./encryption.js";
import { crc32 } from "./binary.js";

// Geometry of a data section, derived rather than hardcoded: the shuffle
// permutes whole 0x100-byte blocks and copies the trailing `size & 0xff` bytes
// through untouched, and the round-2 seed sits in the last 4 bytes - inside
// that untouched tail, which is what makes the tail decryptable from seed[0]
// alone.
function geometry(size) {
  const blocks = Math.floor(size / 0x100);
  const tailStart = blocks * 0x100;
  const seedWord = (size >>> 2) - 1;
  return { blocks, tailStart, firstTailWord: tailStart >>> 2, seedWord, lastXorWord: seedWord - 1 };
}

function toWords(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const words = new Uint32Array(bytes.length >>> 2);
  for (let i = 0; i < words.length; i++) words[i] = dv.getUint32(i * 4, true);
  return words;
}

// Decrypts just the unshuffled tail, which depends only on seed[0].
function tailPlain(words, seed, g) {
  const k1 = new PSOV2Encryption(seed);
  let i = 0;
  for (; i < g.firstTailWord; i++) k1.next();
  const y = new Uint32Array(g.seedWord - g.firstTailWord + 1);
  for (; i <= g.seedWord; i++) y[i - g.firstTailWord] = (k1.next() - words[i]) >>> 0;

  const k2 = new PSOV2Encryption(y[y.length - 1]);
  for (let j = 0; j < g.firstTailWord; j++) k2.next();
  const out = new Uint32Array(g.lastXorWord - g.firstTailWord + 1);
  for (let w = 0; w < out.length; w++) out[w] = (y[w] ^ k2.next()) >>> 0;
  return out;
}

// How many candidate prefixes to carry forward per byte level. Each survivor
// costs 256 more trials at the next level, so this bounds the work; 64 is far
// more headroom than any real save has needed.
const MAX_PREFIXES = 64;

// Recovers seed[0] one byte at a time.
//
// PSOV2Encryption is a lagged Fibonacci generator built from 32-bit
// subtraction, and its seeding is subtraction too. Subtraction only propagates
// borrows upward, so byte k of every keystream word depends only on seed bytes
// 0..k - higher seed bytes cannot affect it. Scoring byte k of the tail by how
// often it decrypts to zero therefore fixes seed byte k independently, ~1000
// trials instead of 2^32.
//
// Scored rather than all-or-nothing: the tail is entirely zero on most saves,
// but a character with enough data reaches into it (one reference save has only
// 4 of 19 tail words zero), and demanding all-zero would reject those outright.
// The correct seed still scores highest because a wrong one only produces a
// zero byte by chance, roughly 19/256 of the time.
//
// Returns candidates best-first. At least 8 always survive - the top 3 bits
// cannot be pinned down here, as nothing carries out of bit 31 - and they are
// NOT interchangeable: they perturb bit 30 of scattered words, so the caller
// must pick between them by checksum.
export function cascadeRound1Seeds(dataSection) {
  const g = geometry(dataSection.length);
  const words = toWords(dataSection);

  const scoreByte = (seed, shift) => {
    const plain = tailPlain(words, seed, g);
    let zeros = 0;
    for (let w = 0; w < plain.length; w++) if (((plain[w] >>> shift) & 0xff) === 0) zeros++;
    return zeros;
  };

  let prefixes = [0];
  for (let k = 0; k < 4; k++) {
    const shift = 8 * k;
    const scored = [];
    let best = -1;
    for (const prefix of prefixes) {
      for (let v = 0; v < 256; v++) {
        const seed = (prefix | (v << shift)) >>> 0;
        const score = scoreByte(seed, shift);
        if (score > best) best = score;
        scored.push({ seed, score });
      }
    }
    // Keep the leaders, with one point of slack in case the true byte ties or
    // is edged out by a lucky wrong candidate.
    prefixes = scored
      .filter((c) => c.score >= best - 1)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_PREFIXES)
      .map((c) => c.seed);
    if (prefixes.length === 0) return [];
  }

  // Rank by total zero bytes across the whole tail so the caller's checksum
  // test almost always succeeds on the first candidate.
  return prefixes
    .map((seed) => {
      const plain = tailPlain(words, seed, g);
      let zeros = 0;
      for (let w = 0; w < plain.length; w++) {
        const p = plain[w];
        for (let b = 0; b < 4; b++) if (((p >>> (8 * b)) & 0xff) === 0) zeros++;
      }
      return { seed, zeros };
    })
    .sort((a, b) => b.zeros - a.zeros)
    .map((c) => c.seed);
}

// Solves the shuffle's reverse table for a known seed[0].
//
// Wherever a plaintext WORD is zero, the unshuffled data must equal K1 - K2
// there, which identifies where each source index lands. It has to be whole
// zero words, not merely zero bytes: round 1 is a 32-bit subtraction whose
// borrows cross byte boundaries, so a zero byte inside a partly non-zero word
// carries no usable constraint.
function solveReverseTable(dataSection, seed0) {
  const g = geometry(dataSection.length);
  const words = toWords(dataSection);
  const k1 = new PSOV2Encryption(seed0);
  const keys1 = new Uint32Array(dataSection.length >>> 2);
  for (let w = 0; w < keys1.length; w++) keys1[w] = k1.next();
  const round2Seed = (keys1[g.seedWord] - words[g.seedWord]) >>> 0;
  const k2 = new PSOV2Encryption(round2Seed);
  const keys2 = new Uint32Array(g.seedWord);
  for (let w = 0; w < g.seedWord; w++) keys2[w] = k2.next();

  const expected = new Uint8Array(g.tailStart);
  const ev = new DataView(expected.buffer);
  for (let w = 0; w < g.tailStart >> 2; w++) ev.setUint32(w * 4, (keys1[w] - keys2[w]) >>> 0, true);

  const reverse = new Uint8Array(0x100);
  for (let z = 0; z < 0x100; z++) {
    let bestDest = 0;
    let best = -1;
    for (let p = 0; p < 0x100; p++) {
      let hits = 0;
      for (let b = 0; b < g.blocks; b++) if (dataSection[b * 0x100 + z] === expected[b * 0x100 + p]) hits++;
      if (hits > best) {
        best = hits;
        bestDest = p;
      }
    }
    reverse[z] = bestDest;
  }
  return { reverse, keys1, keys2, round2Seed };
}

function decryptWith(dataSection, tables, keys1, keys2, g) {
  const unshuffled = tables.shuffle(dataSection, dataSection.length, true);
  const out = new Uint8Array(unshuffled);
  const dv = new DataView(out.buffer);
  for (let w = 0; w < out.length >>> 2; w++) dv.setUint32(w * 4, (keys1[w] - dv.getUint32(w * 4, true)) >>> 0, true);
  for (let w = 0; w < g.seedWord; w++) dv.setUint32(w * 4, (dv.getUint32(w * 4, true) ^ keys2[w]) >>> 0, true);
  return out;
}

function checksumMatches(plain) {
  const dv = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  const stored = dv.getUint32(0, true);
  dv.setUint32(0, 0, true);
  const actual = crc32(plain);
  dv.setUint32(0, stored, true);
  return stored === actual;
}

// Solves the shuffle table for an already-known seed[0] and verifies it by
// checksum.
//
// This is what makes a manually-entered seed work regardless of whether the
// console it came from has matching or differing seeds: `seed[1]` is still
// never needed, because the table is solved from the data using only
// `round1Seed`. A console whose seeds happen to match solves just as well
// this way as the old single-seed path did - the zero-word evidence used
// here comes from the whole save, not only the region cascadeRound1Seeds
// reads, so it isn't a worse method for that case, just a more general one.
//
// Returns { shuffleTables, round2Seed } or null if the given seed doesn't
// check out (most likely because it's simply the wrong seed - a typo, a
// stale value, whatever - not because of anything about the save format).
export function solveShuffleTableForSeed(dataSection, round1Seed) {
  if (dataSection.length < 0x100 || dataSection.length % 4 !== 0) return null;
  const g = geometry(dataSection.length);
  const { reverse, keys1, keys2, round2Seed } = solveReverseTable(dataSection, round1Seed);
  const tables = ShuffleTables.fromReverse(reverse);
  if (!checksumMatches(decryptWith(dataSection, tables, keys1, keys2, g))) return null;
  return { shuffleTables: tables, round2Seed };
}

// Recovers everything needed to decrypt (and re-encrypt) a data section,
// without the caller supplying any seed at all.
//
// Returns { round1Seed, shuffleTables, round2Seed } or null if the save does
// not yield to this - most likely because its tail is not all zero, which the
// cascade depends on. Callers should fall back to asking for a seed and
// passing it to solveShuffleTableForSeed instead.
//
// The checksum is the only acceptable acceptance test: a decrypt with the wrong
// top bits can show a correct name, level and meseta and still be wrong in a
// few bits.
export function recoverDcEncryption(dataSection) {
  if (dataSection.length < 0x100 || dataSection.length % 4 !== 0) return null;
  // Solving the table is the expensive step, so only try the best-ranked
  // candidates; the correct one is normally first.
  for (const round1Seed of cascadeRound1Seeds(dataSection).slice(0, 24)) {
    const solved = solveShuffleTableForSeed(dataSection, round1Seed);
    if (solved) return { round1Seed, ...solved };
  }
  return null;
}
