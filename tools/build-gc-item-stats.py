#!/usr/bin/env python3
"""Builds web/data/item-stats-gc.json from the GameCube game's ItemPMT.prs.

  python3 tools/build-gc-item-stats.py <ItemPMT.prs>

Output: item identifier (as in item-names.json) -> stats, with zeros left out:
  weapon        atp [min, max], ata, mst, grind (max), special (built in),
                needs {atp, mst, ata}, boost [stat, amount]
  armor/shield  dfp, evp, dfpMax, evpMax (largest bonuses the game keeps),
                level (needed, 1-based), boost
  unit          effect [stat, amount], step (size of one "+")
  mag           blast (photon blast its form comes with)
Tools have nothing here that a save can hold.
"""
import importlib.util
import json
import pathlib
import struct
import sys

sys.dont_write_bytecode = True
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "web/data/item-stats-gc.json"
spec = importlib.util.spec_from_file_location("card_images", ROOT / "tools/ep3-extract-card-images.py")
card_images = importlib.util.module_from_spec(spec)
spec.loader.exec_module(card_images)

data = card_images.prs_decompress(pathlib.Path(sys.argv[1]).read_bytes())


def read(fmt, offset):
    values = struct.unpack_from(">" + fmt, data, offset)
    return values[0] if len(values) == 1 else list(values)


root = read("I", len(data) - 16)
weapons, armors, units, _tools, mags = read("5I", root)
boosts = read("I", root + 14 * 4)
WEAPON_GROUPS = 0xAA
BOOST_STATS = ["ATP", "ATA", "EVP", "DFP", "MST", "HP", "LCK", "all stats"]
UNIT_STATS = ["ATP", "MST", "ATA", "EVP", "HP", "TP", "DFP", "LCK", "all stats",
              "EFR", "EIC", "ETH", "ELT", "EDK", "all resistances"]


def records(lists, index, size):
    count, offset = read("2I", lists + index * 8)
    return [offset + i * size for i in range(count)]


def boost(index):
    stat, amount = read("Bxh", boosts + index * 6)
    if index == 0 or stat == 0:
        return 0
    return [BOOST_STATS[(stat - 1) % 8], amount if stat <= 8 else -amount]


def is_s_rank(group):
    return 0x70 <= group <= 0x88 or group >= 0xA5


stats = {}


def add(key, **fields):
    stats[key] = {k: v for k, v in fields.items() if v}


for group in range(1, WEAPON_GROUPS):
    for i, o in enumerate(records(weapons, group, 0x28)):
        if is_s_rank(group) and i:
            continue  # one per S-rank special; the names table's 00 row stands for all
        atp_min, atp_max, *needs, mst = read("6H", o + 0x0A)
        grind, _photon, special, ata, boost_index = read("5B", o + 0x16)
        add(f"00{group:02X}{i:02X}", atp=[atp_min, atp_max], ata=ata, mst=mst, grind=grind, special=special,
            needs={k: v for k, v in zip(("atp", "mst", "ata"), needs) if v}, boost=boost(boost_index))

for kind in (1, 2):
    for i, o in enumerate(records(armors, kind - 1, 0x1C)):
        dfp, evp = read("2h", o + 8)
        caps = read("2B", o + 0x16)
        # The game reads these two caps in the opposite order for shields.
        dfp_max, evp_max = caps if kind == 1 else caps[::-1]
        add(f"01{kind:02X}{i:02X}", dfp=dfp, evp=evp, dfpMax=dfp_max, evpMax=evp_max,
            level=read("B", o + 0x10) + 1, boost=boost(read("B", o + 0x18)))

for i, o in enumerate(records(units, 0, 0x10)):
    stat, amount, step = read("3h", o + 8)
    add(f"0103{i:02X}", effect=[UNIT_STATS[stat], amount] if stat < len(UNIT_STATS) else 0, step=step)

for i, o in enumerate(records(mags, 0, 0x18)):
    blast = read("B", o + 0x0A)
    # Kept even when it's 0 (Farlla), so this one can't use add().
    stats[f"02{i:02X}00"] = {"blast": blast} if blast < 6 else {}

names = json.loads((ROOT / "web/data/item-names.json").read_text())
missing = [k for k in names if k[:2] != "03" and k not in stats and not (k[:2] == "00" and is_s_rank(int(k[2:4], 16)))]
assert not missing, missing
OUT.write_text(json.dumps({k: v for k, v in stats.items() if k in names}, separators=(",", ":")) + "\n")
