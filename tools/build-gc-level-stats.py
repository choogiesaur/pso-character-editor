#!/usr/bin/env python3
"""Builds web/data/level-stats-gc.json from newserv's level-table-v3.json.

  python3 tools/build-gc-level-stats.py <level-table-v3.json>

The source is system/tables/level-table-v3.json in fuzziqersoftware/newserv.
It lists per-level gains; the output has each class's running totals instead,
plus the per-class maximums, in src/levelStats.js's LEVEL_STATS order.
"""
import json
import pathlib
import sys

STATS = ["ATP", "MST", "EVP", "HP", "DFP", "ATA", "LCK"]
OUT = pathlib.Path(__file__).resolve().parent.parent / "web/data/level-stats-gc.json"

table = json.loads(pathlib.Path(sys.argv[1]).read_text())
levels = []
for base, gains in zip(table["BaseStats"], table["LevelDeltas"], strict=True):
    totals = [[base[s] for s in STATS]]
    for gain in gains[1:]:
        # The game doesn't apply LCK gains on level up (they're all 0 anyway).
        totals.append([t + (0 if s == "LCK" else gain[s]) for s, t in zip(STATS, totals[-1])])
    levels.append(totals)
assert len(levels) == 12 and all(len(c) == 200 for c in levels)
result = {"max": [[m[s] for s in STATS] for m in table["MaxStats"]], "levels": levels}
OUT.write_text(json.dumps(result, separators=(",", ":")) + "\n")
