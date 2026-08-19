import { test } from "node:test";
import assert from "node:assert/strict";
import { PSOV2Encryption, ShuffleTables, decryptFixedSizeSection, encryptFixedSizeSection } from "../../src/encryption.js";
import { recoverDcEncryption, cascadeRound1Seeds } from "../../src/dcSeedRecovery.js";

const SECTION_SIZE = 5456; // the DC character struct
const SIGNATURE_OFFSET = 0x428;
const SIGNATURE = 0xa205b064;

// A stand-in for a real character struct: mostly zero, as real saves are
// (~85% of bytes), with the signature and a scattering of content so the
// recovery isn't being handed an unrealistically easy all-zero buffer.
function makePlaintext({ fill = 0 } = {}) {
  const plain = new Uint8Array(SECTION_SIZE);
  const dv = new DataView(plain.buffer);
  dv.setUint32(SIGNATURE_OFFSET, SIGNATURE, true);
  dv.setUint32(0x42c, 1234, true);
  for (let i = 0; i < 200; i++) plain[0x100 + i] = (i * 7 + 3) & 0xff;
  // `fill` pushes content into the trailing region the cascade reads, which is
  // all zero on a fresh save but not on a heavily played one.
  for (let i = 0; i < fill; i++) plain[SECTION_SIZE - 80 + i] = (i * 31 + 11) & 0xff;
  return plain;
}

// Encrypts the way the game does: the shuffle table comes from `shuffleSeed`
// and the round-1 keystream from `round1Seed`, which are separate values.
function encryptWithSeeds(plain, round1Seed, shuffleSeed, round2Seed) {
  const shuffleTables = new ShuffleTables(new PSOV2Encryption(shuffleSeed));
  return encryptFixedSizeSection(plain, round1Seed, false, { round2Seed, shuffleTables });
}

// Compares everything the caller controls. The first word is the CRC-32 and
// the last is the round-2 seed; both are written during encryption, so they
// are not expected to survive a round trip unchanged.
function assertBodyEqual(actual, expected) {
  assert.deepEqual(actual.subarray(4, actual.length - 4), expected.subarray(4, expected.length - 4));
}

test("recovers the seed when both seeds are the same (the case a single seed already handled)", () => {
  const seed = 0x51c2e6a9;
  const plain = makePlaintext();
  const encrypted = encryptWithSeeds(plain, seed, seed, 0xdeadbeef);

  const recovered = recoverDcEncryption(encrypted);
  assert.notEqual(recovered, null);
  assert.equal(recovered.round1Seed, seed);

  const out = decryptFixedSizeSection(encrypted, recovered.round1Seed, false, {
    shuffleTables: recovered.shuffleTables,
  });
  assertBodyEqual(out, plain);
});

test("recovers the seed when the shuffle seed differs from the keystream seed", () => {
  // The case no single-seed search can solve: the searchable space is the
  // diagonal of a 64-bit space, and this save is not on it.
  const round1Seed = 0x3c9f2a17;
  const shuffleSeed = 0x2a175e40;
  const plain = makePlaintext();
  const encrypted = encryptWithSeeds(plain, round1Seed, shuffleSeed, 0x12345678);

  const recovered = recoverDcEncryption(encrypted);
  assert.notEqual(recovered, null);
  assert.equal(recovered.round1Seed, round1Seed);

  const out = decryptFixedSizeSection(encrypted, recovered.round1Seed, false, {
    shuffleTables: recovered.shuffleTables,
  });
  assertBodyEqual(out, plain);
  assert.equal(new DataView(out.buffer).getUint32(SIGNATURE_OFFSET, true), SIGNATURE);
});

test("recovers a save that carries data in the tail the cascade reads", () => {
  // A heavily played character reaches into the trailing region, so the
  // cascade has to score candidates rather than require it to be all zero.
  const plain = makePlaintext({ fill: 60 });
  const encrypted = encryptWithSeeds(plain, 0x8b41d70e, 0x7f10a3b5, 0xabcdef01);

  const recovered = recoverDcEncryption(encrypted);
  assert.notEqual(recovered, null);
  assert.equal(recovered.round1Seed, 0x8b41d70e);
  assertBodyEqual(
    decryptFixedSizeSection(encrypted, recovered.round1Seed, false, { shuffleTables: recovered.shuffleTables }),
    plain
  );
});

test("re-encrypting after an edit produces a save that decrypts back", () => {
  const round1Seed = 0x0f27ab63;
  const plain = makePlaintext();
  const encrypted = encryptWithSeeds(plain, round1Seed, 0x74e10c95, 0x0badf00d);

  const recovered = recoverDcEncryption(encrypted);
  const opts = { shuffleTables: recovered.shuffleTables };
  const decrypted = decryptFixedSizeSection(encrypted, recovered.round1Seed, false, opts);

  decrypted[0x100] = 0x42; // stand in for an edit
  const reEncrypted = encryptFixedSizeSection(decrypted, recovered.round1Seed, false, opts);

  // decryptFixedSizeSection verifies the CRC-32, so this also proves the
  // checksum was rewritten correctly.
  const again = decryptFixedSizeSection(reEncrypted, recovered.round1Seed, false, opts);
  assert.equal(again[0x100], 0x42);
  // The round-2 seed is regenerated on each save, as the game does, so the
  // last word and the checksum over it legitimately differ.
  assert.deepEqual(again.subarray(4, again.length - 4), decrypted.subarray(4, decrypted.length - 4));
});

test("cascade returns the true seed among its candidates, best-ranked first", () => {
  const round1Seed = 0x6d3b90f4;
  const encrypted = encryptWithSeeds(makePlaintext(), round1Seed, 0x9a77c310, 0x5555aaaa);
  const candidates = cascadeRound1Seeds(encrypted);
  assert.ok(candidates.includes(round1Seed), "true seed should be among the candidates");
  // Only the top 3 bits are undetermined, so every candidate agrees below them.
  for (const c of candidates.slice(0, 8)) assert.equal(c & 0x1fffffff, round1Seed & 0x1fffffff);
});

test("gives up rather than returning a wrong answer for data it cannot recover", () => {
  const noise = new Uint8Array(SECTION_SIZE);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 197 + 61) & 0xff;
  assert.equal(recoverDcEncryption(noise), null);
});

test("ShuffleTables.fromReverse reconstructs a table equivalent to the generated one", () => {
  const generated = new ShuffleTables(new PSOV2Encryption(0x0badc0de));
  const rebuilt = ShuffleTables.fromReverse(generated.reverse);
  assert.deepEqual(rebuilt.forward, generated.forward);

  const data = new Uint8Array(0x200);
  for (let i = 0; i < data.length; i++) data[i] = (i * 13) & 0xff;
  assert.deepEqual(rebuilt.shuffle(data, data.length, true), generated.shuffle(data, data.length, true));
  assert.deepEqual(rebuilt.shuffle(data, data.length, false), generated.shuffle(data, data.length, false));
});
