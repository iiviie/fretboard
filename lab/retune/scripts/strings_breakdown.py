"""Per case x tier table of penalty and moved/still landing rates from results/strings-results.json.

    uv run python scripts/strings_breakdown.py [method ...]
"""

import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

d = json.loads((Path(__file__).resolve().parent.parent / "results" / "strings-results.json").read_text())
methods = sys.argv[1:] or ["bp_comb", "oracle_notes", "none"]
for m in methods:
    print(f"== {m}")
    g = defaultdict(list)
    for r in d["items"]:
        if r["method"] == m and "error" not in r and "skipped" not in r:
            for key in ((r["k"], r["tier"]), (r["k"], "*")):
                g[key].append(r)
    print(f"{'case':8s} {'tier':4s} {'n':>3s} {'moved':>6s} {'still':>6s} {'logmel':>7s}")
    for (case, tier), rs in sorted(g.items()):
        def mean(k):
            v = [r[k] for r in rs if r.get(k) is not None]
            return np.mean(v) if v else float("nan")
        print(f"{case:8s} {tier:4s} {len(rs):3d} {mean('string_land_moved'):6.2f} {mean('string_land_still'):6.2f} {mean('logmel_db'):7.2f}")
