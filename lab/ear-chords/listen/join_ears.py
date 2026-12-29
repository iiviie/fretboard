"""
Several networks in one file; ear.look takes the mean of what they say. Teach the names (teach_names.py) afterwards.

    python join_ears.py OUT.npz ONE.npz TWO.npz ...
"""
import sys

import numpy as np

out, *files = sys.argv[1:]
both = {}
for i, f in enumerate(files):
    for k, v in np.load(f).items():
        if not k.startswith('name') and k != 'change':
            both[(str(i + 1) if i else '') + k] = v
np.savez(out, **both)
