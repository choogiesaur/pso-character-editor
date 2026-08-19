# DC test data - technical notes

Cross-cutting technical and investigation notes for Dreamcast PSO save data:
the format, the cipher, and how the seeds were worked out. `vmu/` holds
synthetic saves made in the Flycast emulator, which carry no personal data and
are the fixtures referred to throughout.

Findings here were established against real Dreamcast cards from two consoles,
kept outside this repository. Those are referred to below as "console A's" and
"console B's" cards purely to keep the two consoles apart.

## VMU image parsing

Raw 128KB VMU flash dumps are parsed directly from each image's root
block, FAT, and directory per the Dreamcast VMU filesystem format (block
size 512 bytes, root block = block 255, directory/FAT locations read from
the root block rather than assumed) - see `src/vmu.js`. Every entry it
finds decodes to a real, recognizable Dreamcast save file, a good sign the
parser is reading the real filesystem structure correctly rather than
garbage.

Reproducing a character extract/decode from a raw VMU image:

```sh
node bin/extract-vmu-file.js vmu/v1-EUR1-guildcard-bios-usa.bin PSO______SYS out.vms
node bin/dump-dc-character.js out.vms --seed=1a9a2948
```

That example works only because `v1-EUR1-*` comes from a console whose two
seeds happen to coincide. `bin/dump-dc-character.js` still takes a `--seed` and
builds the shuffle table from it, so it fails on any two-seed save (try
`vmu/v1-AAA-twoseed-snapshot-1.bin` with its `0xfffff86f` and the checksum
throws). `src/dcSeedRecovery.js` has no such limit - it recovers the seed *and*
solves the shuffle table from the ciphertext alone, which is what
`bin/dump-dc-guild-cards.js` and the web editor use. See "The cipher takes two
seeds" below.

## Note on `.bin`/`.vmd` dumps of the same card

For every slot, `.bin` and `.vmd` (where both exist) were checked by
following each file's actual FAT block chain (not just comparing raw byte
ranges, which is misleading here since VMU files aren't always stored
contiguously) - every named file, PSO saves included, decodes to identical
bytes from either dump. Raw whole-image byte diffs between the two do exist
for some slots, but only in blocks not currently owned by any live file
(leftover remnants of previously-deleted files in free space), so they
don't affect any of the games or saves actually on the card.

## Seed history: how console A's `0xeac63e42` was found, and what got deleted

This card's PSO save data went through two rounds of investigation, and the
project used to document a different, now-obsolete seed. Recording this
here so it doesn't get relitigated.

**Round 1 (earlier session).** Slots 01, 04, and 06 were believed to share
round-1 seed `0x3776055b`, found by brute force against an earlier set of
extracted `.vms` files (kept at the time in `01/01-decrypt/` and
`04/04-decrypt/` subfolders). Slot 07 didn't brute-force in reasonable time,
but its seed turned out to be sitting in slot 06's own decoded `serialNumber`
field: `0xeac63e42`. At the time this looked like an odd cross-reference
("this field doesn't reliably mean 'this character's own account'").

**Round 2.** While reviewing which files in `01/` and `04/`
were safe to delete, decrypting the *current* slot 01/04 `.bin` character data
with `0x3776055b` started failing its checksum - the seed no
longer worked, even though the decoded character (name, level, playtime,
creation timestamp, etc.) in `01-decrypt/`/`04-decrypt/` matched what was
already documented. Running `bin/find-dc-seed.js` fresh against the current
`01/PSO_____.VMS` found a *different* seed: `0xeac63e42` - the same value
already known for slot 07. Testing `0xeac63e42` directly against the current
04, 06, and 07 files confirmed it decrypts all of them too, and decodes to
character data identical to what was already documented for each. So the
"cross-reference" from round 1 wasn't a coincidence - `0xeac63e42` is just
this account's real current seed, shared across every slot.

**Conclusion:** `0x3776055b` isn't wrong, exactly - it decrypted a real,
earlier capture of slots 01 and 04's save data (same character, same stats,
just an older seed). But it no longer matches any of that console's current
files; the verified value is `0xeac63e42`.

**What got deleted as a result** (all confirmed reproducible from the
current `.bin` files before removal):
- `01/01-decrypt/` and `04/04-decrypt/` in full - the older-seed captures
  and their VMI/VMS sidecars. One file in `01/01-decrypt/` (`PSO__G.VMS`,
  a "guild card") turned out to be a misplaced duplicate of slot 04's guild
  card - slot 01 never had one of its own.
- Per-slot `PSO_____.VMI`/`.VMS` (and `07/PSO-Guild.VMI`/`.VMS`) extracts -
  byte-identical to what `bin/extract-vmu-file.js` reproduces from the
  `.bin` files on demand.
- `01/PSO_____.decrypted.VMS` - an old decrypted dump whose header didn't
  match a fresh decrypt (diverged at the VMS header's CRC field for reasons
  never fully explained); superseded by `bin/dump-dc-character.js`.
- `01/PSO seed.txt` - a scratch note recording the now-obsolete
  `0x3776055b` brute-force result.

## The cipher takes two seeds, not one

This is the finding that made console B's cards decryptable at all, and it is not a
JP-vs-US/EU format difference. The decrypt routine is byte-for-byte identical
(224/224 bytes) between the JP and US executables, with the same constants; only
the RAM address of the seed array differs (`0x8c4c3190` on JP, `0x8c494230` on
US). Every region's build takes two seeds. What differs is the *values*: saves
that decrypt with a single seed happen to have `seed[0] == seed[1]`.

Reading the JP executable's own decrypt routine settled it. `FUN_8c15e2c8` (at
`0x8c15e2c8`, called on the raw 5456-byte struct straight after it is read off
the VMU) does:

```
setSeed(crypt, seedArray[1]);  buildShuffleTable(crypt);  shuffle(src, dst, 0x1550)
setSeed(crypt, seedArray[0]);  round1_subtract(dst, 0x1550)      // data[w] = key - data[w]
setSeed(crypt, dst[0x154c]);   round2_xor(dst, 0x154c)           // data[w] ^= key
```

`seedArray` is a two-element array: **`seed[1]` seeds the byte-shuffle table and
`seed[0]` seeds the round-1 keystream.** A single-seed implementation can only
ever decrypt saves where the two coincide - a 32-bit search covers just the
diagonal of what is really a 64-bit space, which is why no search ever succeeded
on console B's cards. Region was a red herring throughout.

Everything else in this project's implementation is confirmed byte-exact against
the game code: struct size `0x1550` (5456), round-2 seed at `0x154c` (5452)
covering `[0, 0x154c)`, 0x100-byte shuffle blocks with the trailing `size & 0xff`
bytes copied through unshuffled, `key - data` for round 1 and `data ^ key` for
round 2, and signature `0xA205B064` at struct offset `0x428`.

The load-time validator is `FUN_8c15f970(struct + 0x420, reference)`, which
returns 6 (accept) only if the save's `creationTimestamp` (`+0x424`) matches a
reference value *and* its signature (`+0x428`) is `0xA205B064`; it returns 4 on
a timestamp mismatch, 5 on a signature mismatch and 2 on a save-count
comparison. Those return codes are what drive "This file is damaged." vs "This
file cannot be used to play the game.".

### The cipher leaks the seed a byte at a time

`PSOV2Encryption` is a lagged Fibonacci generator built entirely from 32-bit
**subtraction**, and its seeding step is subtraction too. Subtraction only
propagates borrows *upward*, so byte `k` of every keystream word is a function
of seed bytes `0..k` alone - higher seed bytes cannot influence it. The round-2
seed is read out of the unshuffled tail, so the property survives round 2 as
well.

That makes `seed[0]` recoverable **byte by byte**: score byte 0 of the tail
words by how often it decrypts to zero, then byte 1, and so on. About 1000
trials instead of 2^32, and it runs instantly.

Two traps worth remembering:

- Any seed sharing only the *correct low byte* reproduces all the zero low
  bytes, so a plain zero-count search happily returns unrelated seeds that look
  partially right. Two such false positives once passed a 19-of-76 threshold and
  even solved 64 of 256 shuffle entries. The tell is `00` in exactly every 4th
  byte - the low byte of each little-endian word - rather than genuinely zero
  words.
- The cascade leaves 8 candidates differing only in the top 3 bits, and **they
  are not interchangeable.** An early assumption that the shift cancels in
  `S = K1 - K2` and `P = (K1 - S) ^ K2` was wrong: they perturb bit 30 of
  scattered words, showing up as single-bit corruption (the signature reading
  `0xE205B064` instead of `0xA205B064`, or an ASCII `c` becoming `#`) while the
  rest of the struct still looks perfectly valid. A decrypt can show the correct
  name, level and meseta and still be wrong in a few bits, so **CRC-32 is the
  only acceptable acceptance test.**

### Recovery, and why `seed[1]` is never needed

With `seed[0]` known, the expected unshuffled data is `K1[w] - K2[w]` wherever
the plaintext is zero, which lets the shuffle table be *solved* directly rather
than searched. So nothing ever needs `seed[1]`, and a save can be opened without
the user knowing (or being able to know) either value. `src/dcSeedRecovery.js`
is the production implementation; `../../tools/dc-seed-recovery/` holds the
staged versions and the dead ends, with `recover.mjs` as the entry point and
`score-shuffle-seed.mjs` if the literal `seed[1]` value is wanted (a blind
32-bit scoring search, ~25 minutes).

Verified against every save available:

| Console | seed[0] | Verification |
|---|---|---|
| console A (4 saves) | `0xeac63e42` | CRC ok on all 4; matches the value already known for that console, recovered from scratch |
| console B (3 saves) | `0xd064111c` | CRC ok on all 3 - the original problem |
| `vmu/` (19 saves) | various, see `vmu/README.md` | CRC ok on all 19, including several that no single-seed search could ever have found |

### How the two seeds relate

| Console | seed[0] | seed[1] | Relationship |
|---|---|---|---|
| console A's | `0xeac63e42` | `0xeac63e42` | identical |
| console B's | `0xd064111c` | `0x111c533a` | overlap: low 16 bits of seed[0] are the high 16 bits of seed[1] |
| `vmu/v1-AAA-twoseed-*` | `0xfffff86f` | `0xf86f4769` | same 16-bit overlap |
| `vmu/v1-JPN-twoseed-*` | `0xffed1222` | `0xffffff87` | neither |

Every pair is verified by decrypting through the game's own `ShuffleTables`
generation (not the solved table) and checking CRC-32.

There is **no single rule** across the four: two consoles are identical, two
overlap by 16 bits, and one does neither. The two 16-bit overlaps are not chance
(2^-32 for both) and look like two overlapping big-endian windows onto one
48-bit value - console B's reads `d0 64 11 1c 53 3a`, seed[0] from bytes 0-3 and
seed[1] from bytes 2-5 - but the fourth console breaks it, so it is not the
general rule. Consoles whose seeds are identical are the ones that always
decrypted, and console A's value equals the serial number stored in his character
data, which suggests those take both seeds from the typed serial.

Several recovered values are small negative numbers when read as signed 32-bit
(`0xffffff87` = -121, `0xfffff86f` = -1937, `0xffed1222` = -1240030), which
hints the underlying quantity is produced by subtraction rather than being a
serial number at all. Not resolved: only *reads* of the seed array have been
located in the executable, never the write, so where these values come from is
still unknown. None of it affects decryption.

Where the overlap does hold, `seed[1]` is findable in 2^16 tries instead of
2^32.

### What the reference implementations do

Checked, because if an upstream tool already modelled two seeds this would have
been a porting bug here rather than a gap:

- **psotool** (`p1pkin/psotool`, the reference this project's encryption layer
  was checked against). Its `pso_decrypt()` declares `u32 gameSN[2]` and uses
  `gameSN[1]` to build the shuffle table and `gameSN[0]` for the subtract round
  - the *same array and the same indices* as the game's `seedArray`. So the
  two-seed structure was known to its author. But the very next line is
  `gameSN[0] = gameSN[1] = sn;`, collapsing them, because the tool's whole
  interface takes a single serial number. Its "lost/unknown serial number
  recovery" therefore brute-forces one 32-bit value and cannot solve a save
  whose seeds differ.
- **newserv** (`fuzziqersoftware/newserv`) has no DC VMS save decryption at all
  - only the shared primitives (`PSOV2Encryption`, `ShuffleTables`). Every
  data-section entry point takes a single `uint32_t round1_seed`, and
  `ShuffleTables` is constructed from one `PSOV2Encryption&`.

So `src/encryption.js` taking a single `round1Seed` was a faithful port of
psotool's own limitation, not a mistake introduced here - but the `gameSN[2]`
naming was a standing hint that the two values are separate.

No public implementation handles the case where they differ, which is consistent
with reports on Dreamcast-Talk of saves whose serial simply will not
brute-force, and the usual advice there to try the guild card file first.

### Historical: the "JPN mystery"

Before the two-seed finding, JPN saves looked like a regional format difference
and resisted every approach: the formula-candidate search (exhausted on three
independent JPN saves), a blind 32-bit search on the signature, a blind search
on the checksum alone, a wider search over a third "version" slot, scanning a
live 16MB RAM dump for the raw seed at every offset in both endiannesses, and
searching the retail `1ST_READ.BIN` for the generation constants. None could
have worked - they all assumed one seed. BIOS region was ruled out separately
and correctly (the same console gives the same seed under a USA or PAL BIOS).
Kept here only so the same ground isn't covered again.

## Guild card files

The guild card file (`PSO______GCD`, or `PSO______2GC` on V2) uses the same
cipher and the same seed as the character save. It looked undecryptable for a
long time purely because of geometry:

- Only the first `0x3214` bytes of the `0x3314`-byte data section are encrypted.
  The trailing `0x100` bytes (event flags) are plaintext, so the round-2 seed
  sits at `0x3210`, not at the end of the section.
- The stored CRC-32 covers only the first `0x1550` bytes - the *character*
  struct's size, reused here without adjusting the length. psotool calls this a
  copy&paste bug in the game. V2 checksums `0x16fc`, again the character struct
  size for that version.
- V1 and V2 are told apart by the VMS description: `PSO/GUILD_CARD` versus
  `PSOV2/GUILD_CARD`. There is no "PSO2" prefix anywhere.

`src/dcGuildCardFile.js` decodes both; `bin/dump-dc-guild-cards.js` prints them.
Recovering the seed from a guild card file alone leaves bit 31 undetermined -
its checksum covers too little of the section to distinguish the two values, and
both decrypt identically - so the character save's seed is preferred when the
same VMU has one.

## Timestamps use the Dreamcast epoch

DC save timestamps count from **1950-01-01**, the console RTC's own epoch, not
from the Unix epoch. Reading them as Unix time puts every save 20 years late.
Confirmed three ways against real files:

- Saves made in an emulator come out at the current date rather than 2046.
- console B's cards come out in 2001/2002 rather than an impossible 2021/2022.
- one console's slots 04 and 07 land exactly on **1998-11-27**, the date a Dreamcast's
  clock defaults to when its battery has gone flat.

`src/dcGuildCardFile.js` exports `DC_EPOCH_UNIX_SECONDS` and
`dcTimestampToDate()`. The GameCube files use a *different* epoch (2000-01-01),
so don't reuse one for the other.

## Emulator saves, and the emulated console's identity

`vmu/` holds synthetic saves made in Flycast, covering V1/V2, several regions,
and consoles whose two seeds differ - the cases the real cards don't provide.
See `vmu/README.md` for what each file is.

**Flycast fabricates the console identity.** Its `core/hw/flashrom/nvmem.cpp`
generates the emulated console's account identity with plain C `rand()`
(`console_id[i] = rand()`), unrelated to the real Sega prime-product formula
(`generatePrimes`/`seedForSmartIndex` in `src/dcSeedSearch.js`, ported from
psotool). This is the emulator's own peripheral code, not driven by which BIOS
ROM is loaded - confirmed by testing a real BIOS with a fresh flash and still
getting a non-formula identity. The `language` byte on a freshly-created
character is likewise just an unconditional echo of Flycast's own
`Dreamcast.Language` setting, not evidence of which BIOS was active.

In practice the live `dc_nvmem.bin` ends up with a stub factory partition
(`00211Dreamcast` plus a random 8-byte console ID) in place of the complete
factory record - machine code, manufacture date, real console ID - present in a
genuine `dc_flash.bin`. Deleting `dc_nvmem.bin` does not help; it is rebuilt the
same way.

**Typing a real serial works, sometimes.** Entering a formula-derived serial at
the in-game "Go Online" prompt does cause the game to adopt it: `0xFDC8187E`
typed in produced a save that decrypts with exactly that seed on the first
attempt (`vmu/v1-USA2-typed-serial.vms`). Repeating the procedure on a JPN
character did *not* reproduce it - that console kept its own fabricated identity
(`vmu/v1-BBB-typed-serial.vms`). So the mechanism is real but not reliable.

**Running a real card in the emulator can damage it.** With the emulated console
holding a fabricated identity, PSO will rewrite the *guild card file* on a real
card using its own seed while leaving the character save untouched, so the card
ends up with its two PSO files bound to different consoles. Observed directly: a
copy of console A's slot 04 came back with a `PSO______GCD` that only decrypts with
the emulator's `0xfffff86f`, not with `0xeac63e42`. Work on copies.

### Still unexplained: "This file is damaged."

Some emulator-made saves show "This file is damaged." in-game while decrypting
perfectly here - `vmu/v1-JPN5-damaged-in-game.vms` decrypts with
`seed[0] = 0xffffffeb`, CRC and signature both valid - so the damage is not in
the save data, and it is independent of round-1-seed correctness.

The leading theory is session contamination rather than anything
region-specific: `dc_nvmem.bin` (which holds the fabricated console identity)
was deleted and regenerated many times while swapping BIOS files. If PSO ties
save validity to the console identity present *at creation time* - plausible,
and it would explain why "This file is damaged." and "This file cannot be used
to play the game." are two distinct messages, corruption versus wrong-console -
then any character created before a later flash reset would show as invalid
afterwards. Supporting evidence: a character created fresh with no reset since
shows fine, while one created before a later reset shows damaged, yet the two
`PSO______SYS` files are byte-identical at the container/header level (same
checksum validity, same `dataSize`, same descriptor fields per `src/vms.js`).
Whatever distinguishes them isn't visible at that level.

**Test not yet done:** redo the typed-serial flow end-to-end in one continuous
session with no BIOS swap or flash reset between character creation and testing.
If that reproduces a working seed, it confirms the contamination theory.

### Static analysis findings

From the JP retail `1ST_READ.BIN`, disassembled with Ghidra. The scripts used
for that, the disc images, the extracted executables and the analysed Ghidra
project have all since been deleted - reproducing any of this means re-ripping
the disc, re-extracting the executable and re-running the analysis. The
findings:

- The UI strings "This file is damaged." and "This file cannot be used to play
  the game." are **not** in the executable, the BIOS, or Flycast's own binary -
  they exist only in a resource decompressed into DC RAM at runtime, at guest
  addresses `0x8cd07a25` and `0x8cd094ea`, in a save/VMU system-message pool
  distinct from the network/online-message table baked into the executable at
  `0x8c286c38`.
- `FUN_8c15ea64` is the real VMU-slot open/validate routine: it opens
  `PSO______SYS` first, computes some check, and returns early if that check
  fails - *before* ever attempting to open `PSO/MAIN_DATA`. This is the
  strongest lead for where the pass/fail decision is made, and is consistent
  with the "damaged" determination happening independently of round-1-seed
  correctness.
- Flycast's built-in GDB stub (`Debug.GDBEnabled`/`GDBPort`/
  `GDBWaitForConnection`) is **not usable** in the Flatpak build - the config
  keys exist but no server implementation is compiled in (zero `GdbServer`-type
  strings in the binary, no Debug panel in the UI). Live investigation used a
  standalone monitor reading DC RAM via `/proc/<pid>/mem` instead, which works
  without ptrace or GDB.

## `unknown_a2` value check (`PlayerVisualConfigSharedT::unknown_a2`, 8 bytes)

newserv's source (`PlayerSubordinates.hh`) documents this field only as
"unknown" - no code in newserv reads or writes it, unlike some of its
neighboring fields (which newserv itself repurposes for an NPC-appearance
backup feature). Checked its actual value across every real save currently
available, to see whether "unknown" also means "always zero" in practice:

| Source | `unknown_a2` |
|---|---|
| GC fixture (`test/gc/`, scrubbed), all 4 slots | `0000000000000000` |
| DC fixture (`test/dc/dc-character-fixture.vms`, scrubbed) | `0000000000000000` |
| console A's slot 01 (playtime 291s) | `0000000000000000` |
| console A's slot 04 (playtime 2,483s) | `0000000000000000` |
| console A's slot 06 (playtime 419,303s - most-played) | `0000000000000000` |
| console A's slot 07 | `0000000000000000` |

Always zero across every real character sampled here, including the
most-played one (116+ hours) - consistent with it genuinely never being
written by the real client.
