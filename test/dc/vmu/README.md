# Flycast VMU test saves

Synthetic Dreamcast PSO saves made in the Flycast emulator - no personal data,
safe as fixtures. `.bin` files are whole 128KB VMU images; `.vms` files are a
single `PSO______SYS` extracted from one.

Every file here decrypts with a matching CRC-32, verified by
`src/dcSeedRecovery.js`. Names below record what each one actually contains
rather than the emulator slot it came from - the values in the table were read
back out of the files, not copied from notes.

| File | Version | Character | seed[0] | Why it's kept |
|---|---|---|---|---|
| `v1-EUR1-guildcard-bios-pal.bin` | V1 | EUR1 | `0x1a9a2948` | Has a V1 guild card file (`PSO______GCD`). Regenerated under a PAL BIOS. |
| `v1-EUR1-guildcard-bios-usa.bin` | V1 | EUR1 | `0x1a9a2948` | Same console under a USA BIOS - identical seed, which is the evidence that BIOS region does not affect the seed. |
| `v1-USA-same-console-as-EUR1.bin` | V1 | USA | `0x1a9a2948` | A second character on the same emulated console, so a different save with the same seed. |
| `v2-guildcard-2gc.bin` | **V2** | - | `0xe4367ca4` | The only V2 save here. Carries `PSO______2GC`, the V2 guild card filename, and a 5884-byte (`0x16fc`) character struct - the fixture for both V2 quirks. Its character does not decode with the V1 layout, as expected. |
| `v1-AAA-twoseed-snapshot-1.bin` | V1 | AAA | `0xfffff86f` | Two-seed console (seed[1] `0xf86f4769`, the 16-bit overlap case). Three snapshots of the same slot taken minutes apart; the `PSO______SYS` differs in each. |
| `v1-AAA-twoseed-snapshot-2.bin` | V1 | AAA | `0xfffff86f` | " |
| `v1-AAA-twoseed-snapshot-3.bin` | V1 | AAA | `0xfffff86f` | " |
| `v1-JPN-twoseed-bios-jpn.bin` | V1 | JPN | `0xffed1222` | Two-seed console where seed[0] and seed[1] follow no pattern at all. |
| `v1-JPN-twoseed-bios-usa.bin` | V1 | JPN | `0xffed1222` | Same console under a USA BIOS - the second BIOS-irrelevance pair. |
| `v1-USA2-typed-serial.vms` | V1 | USA2 | `0xfdc8187e` | A formula-derived serial typed into the in-game Go Online prompt; the save then uses exactly that value as its seed. |
| `v1-BBB-typed-serial.vms` | V1 | BBB | `0xfffff86f` | The same experiment repeated on a JPN character - the typed serial was *not* adopted, the console's own value was kept. |
| `v1-JPN2.vms` | V1 | JPN2 | `0xffed1222` | |
| `v1-JPN3-real-bios.vms` | V1 | JPN3 | `0xffffffb9` | Created under a genuine BIOS dump. |
| `v1-JPN4.vms` | V1 | JPN4 | `0xffffffeb` | |
| `v1-JPN7-a.vms` | V1 | JPN7 | `0xfffff86f` | Two saves of the same character, different save points. |
| `v1-JPN7-b.vms` | V1 | JPN7 | `0xfffff86f` | " |
| `v1-JPN-level4-after-forest.vms` | V1 | JPN | `0xffed1222` | **Level 4** - the only character here past level 0, so the only fixture with real inventory/progress data. |
| `v1-JPN-level4-real-bios.vms` | V1 | JPN | `0xffed1222` | The same character at a different save point. |
| `v1-JPN5-damaged-in-game.vms` | V1 | JPN5 | `0xffffffeb` | Shows "This file is damaged." in-game, yet decrypts perfectly here - the fixture for the still-unexplained damaged-save behaviour. |

Several of these seeds could not be found by any single-seed search, which is
what the two-seed recovery in `src/dcSeedRecovery.js` exists for.
