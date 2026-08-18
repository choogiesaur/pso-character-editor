// DC round-1 seed search: the candidate-generation scheme and the
// decrypt-and-check step, shared between the Node CLI (bin/find-dc-seed.js)
// and the browser-based seed finder (web/seedFinder*.js) so the two can't
// drift apart.
//
// PSO's "serial number" isn't an arbitrary 32-bit value - psotool
// (https://github.com/p1pkin/psotool, the reference DC save tool this
// project's encryption/checksum layer was already checked against) reveals
// it's generated as the product of 3 specific primes (one selecting
// game version + region, two from two large prime tables), then obscured
// with a fixed per-nibble substitution cipher. Confirmed by reproducing two
// independently-known-correct seeds exactly via this scheme - not a guess.
// That means the real search space is tiny compared to the full 2^32:
// NUM_VERSIONS x NUM_REGIONS x PRIME_IDX1_LEN x PRIME_IDX2_LEN (~53M in the
// worst case) instead of 4.3B - about 80x smaller. Callers should try this
// "smart" space first and only fall back to a blind full-space search if no
// generated candidate matches (e.g. for a save this scheme doesn't apply to).

import { decryptFixedSizeSection } from "./encryption.js";
import { DcCharacterView } from "./dcCharacter.js";

export const PRIME_MAX = 9592;
export const PRIME_IDX0 = 25;
export const PRIME_IDX1 = 168;
export const PRIME_IDX2 = 1229;
export const PRIME_IDX1_LEN = 1061;
export const PRIME_IDX2_LEN = 8353;
export const NUM_TO_SN = [0x9, 0x7, 0x5, 0xc, 0xf, 0x0, 0x3, 0x2, 0xa, 0xe, 0x1, 0xb, 0x6, 0x4, 0xd, 0x8];
export const NUM_REGIONS = 3;
export const NUM_VERSIONS = 2; // V1, V2

export const SMART_SPACE_SIZE = NUM_VERSIONS * NUM_REGIONS * PRIME_IDX1_LEN * PRIME_IDX2_LEN;
export const BLIND_SPACE_SIZE = 0x100000000;

// PSO's own "signature" field is a fixed magic constant present on every
// real DC character save - see src/dcCharacter.js's file comment. Checking
// it (not just the checksum) avoids false positives: the checksum alone is
// only 32 bits, so once a large fraction of the blind space has been tried,
// accidental collisions become non-negligible.
export const EXPECTED_SIGNATURE = 0xa205b064;

export function generatePrimes(count) {
  const primes = [];
  let n = 2;
  function isPrime(x) {
    for (let i = 2; i * i <= x; i++) if (x % i === 0) return false;
    return true;
  }
  while (primes.length < count) {
    if (isPrime(n)) primes.push(n);
    n++;
  }
  return primes;
}

function applySubstitution(sn) {
  sn = sn >>> 0;
  for (let i = 0; i < 32; i += 4) {
    const nibble = (sn >>> i) & 0xf;
    sn = (sn & ~(0xf << i)) | (NUM_TO_SN[nibble] << i);
  }
  return sn >>> 0;
}

// Maps a flattened index in [0, SMART_SPACE_SIZE) to the seed it generates.
// Index space: ver * (NUM_REGIONS * PRIME_IDX1_LEN * PRIME_IDX2_LEN) +
// region * (PRIME_IDX1_LEN * PRIME_IDX2_LEN) + idx1 * PRIME_IDX2_LEN + idx2
export function seedForSmartIndex(primes, pos) {
  const perRegion = PRIME_IDX1_LEN * PRIME_IDX2_LEN;
  const perVersion = NUM_REGIONS * perRegion;

  const ver = Math.floor(pos / perVersion);
  const rem1 = pos % perVersion;
  const region = Math.floor(rem1 / perRegion);
  const rem2 = rem1 % perRegion;
  const idx1 = Math.floor(rem2 / PRIME_IDX2_LEN);
  const idx2 = rem2 % PRIME_IDX2_LEN;

  const p0 = primes[PRIME_IDX0 + ver + region * 30];
  const p1 = primes[idx1 + PRIME_IDX1];
  const p2 = primes[idx2 + PRIME_IDX2];
  return applySubstitution((p0 * p1 * p2) >>> 0);
}

// Returns true (and nothing else - callers already have `seed`) if `seed`
// decrypts `dataSection` to a valid-looking DC character.
export function isCandidateSeedCorrect(dataSection, seed) {
  try {
    const decrypted = decryptFixedSizeSection(dataSection, seed >>> 0, false, {});
    return new DcCharacterView(decrypted).signature === EXPECTED_SIGNATURE;
  } catch {
    return false;
  }
}
