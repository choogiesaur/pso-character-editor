# DC save seed recovery

Tooling for Dreamcast PSO saves that `src/encryption.js` cannot decrypt,
however long you search for a seed.

## Why some saves never decrypt

The save cipher takes **two independent 32-bit seeds**, not one:

```
setSeed(crypt, seed[1]);  buildShuffleTable();  shuffle(data, 0x1550)
setSeed(crypt, seed[0]);  round1_subtract(data, 0x1550)   // data[w] = key - data[w]
setSeed(crypt, data[0x154c]);  round2_xor(data, 0x154c)   // data[w] ^= key
```

`seed[1]` seeds the byte-shuffle table and `seed[0]` seeds the round-1
keystream. The game reads both out of a two-element array (at `0x8c4c3190` in
the JP build, `0x8c494230` in the US build); the decrypt routine is otherwise
byte-for-byte identical between those builds, so this is **not** a regional
format difference.

`src/encryption.js` takes a single `round1Seed` and uses it for both, so it
only works on saves whose two values happen to be equal - which is the common
case, and why the limitation stayed invisible. When they differ, a 32-bit
search covers only the diagonal of what is really a 64-bit space and cannot
succeed no matter how long it runs.

This limitation is inherited, not introduced here. `p1pkin/psotool`, the
reference implementation this project's encryption layer was checked against,
declares `u32 gameSN[2]` and uses `gameSN[1]` for the shuffle and `gameSN[0]`
for the subtract - the same array and indices as the game - but then sets
`gameSN[0] = gameSN[1] = sn`, because its interface takes one serial number.
`fuzziqersoftware/newserv` has no DC VMS save decryption at all, and all of
its data-section entry points take a single `uint32_t round1_seed`. So no
public implementation handles the differing-seed case.

## Recovering the seeds

`seed[1]` is never needed: the shuffle table can be solved from the data.

**Stage 1 - `seed[0]`, byte by byte.** `PSOV2Encryption` is a lagged Fibonacci
generator built from 32-bit *subtraction*, and its seeding is subtraction too.
Subtraction only propagates borrows upward, so byte `k` of every keystream
word depends only on seed bytes `0..k`. The shuffle leaves the trailing
`size & 0xff` = 80 bytes untouched, and the round-2 seed lives at `0x154c`
inside that tail, so the tail decrypts from `seed[0]` alone. Requiring byte 0
of all 19 tail words to decrypt to zero fixes seed byte 0, then byte 1, and so
on: about 1000 trials instead of 2^32.

**Stage 2 - the shuffle table.** Wherever a plaintext *word* is zero, the
unshuffled data must equal `K1 - K2`, which identifies where each source index
lands. Pooling several saves from the same console (they share one table)
resolves what any single save leaves ambiguous.

**Stage 3 - pick the right candidate.** Stage 1 leaves 8 candidates differing
only in the top 3 bits. Those bits are *not* harmless: they perturb bit 30 of
scattered words, so a decrypt can show a correct name, level and meseta and
still be wrong in a few bits. Only the CRC-32 settles it.

## Two traps

Both produced convincing-looking wrong answers during development:

- Any seed sharing merely the correct **low byte** reproduces a zero in every
  4th byte of the tail, because of the same byte-locality property the cascade
  exploits. That looks like a partial hit and is not one. The tell is `00` at
  exactly every 4th position rather than genuinely zero words.
- A zero **byte** does not imply the enclosing **word** is zero, and round 1 is
  a 32-bit subtraction whose borrows cross byte boundaries. Matching the table
  on zero bytes rather than zero words mis-assigns a few entries, which
  corrupts the odd byte and breaks the CRC while leaving the save looking
  broadly correct.

The CRC-32 at offset 0 (polynomial `0xEDB88320`, over all `0x1550` bytes with
that field zeroed) is the only acceptable test that a decrypt is right.

## Usage

```
node recover.mjs <vmu-image.bin> [more-from-the-same-console.bin ...]
```

Runs all three stages and verifies the CRC. Give it several saves from one
console when you have them - it makes stage 2 much more reliable.

Verified against every reference save available: a real console whose seeds
differ (`0xd064111c`/`0x111c533a` - the original problem that started this
investigation), several emulated consoles whose seeds differ too (`0xffed1222`
and `0xfffff86f`, plus other JPN identities in `vmu/` with their own distinct
seed[0] values), and, as a control, by recovering a known-correct seed from
scratch on a console whose two seeds are equal.

## The other scripts

Stages and dead ends, kept because they document the route:

| Script | Purpose |
|---|---|
| `cascade-seed0.mjs` | Stage 1 on its own |
| `solve-shuffle.mjs` | Stage 2 for a single save |
| `solve-combined.mjs` | Stage 2 pooled over several saves, then decrypt and CRC-check |
| `solve-iterative.mjs` | Word-aware refinement of the table |
| `decrypt-two-seed.mjs` | Decrypt with a known `seed[0]` plus a solved table |
| `score-shuffle-seed.mjs` | Recover the literal `seed[1]` value, if wanted (blind 32-bit, ~25 min) |
| `find-shuffle-seed.mjs` | Exact-match variant of the above |
| `repair-table.mjs` | Repair a near-correct table using the CRC as an oracle |
| `tail-seed-search.mjs` | Pre-cascade search of the tail; superseded by `cascade-seed0.mjs` |
| `blind-zero-search.mjs` | Blind 32-bit single-seed search scored by zero-byte count; superseded, kept as the reference for why the old approach could not work |

## Guild card files

Guild card files (`PSO______GCD`, `PSO______2GC` on V2) use the same cipher
and the same seed as the character save - recovering it works exactly as
above, and nothing here is a second secret to find. `src/dcGuildCardFile.js`
decodes them (different geometry - encrypted region size, checksum length -
see its own header comment for why); `bin/dump-dc-guild-cards.js` is the CLI.
