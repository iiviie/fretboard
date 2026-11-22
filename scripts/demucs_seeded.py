"""
Demucs' command line with its random time shifts made repeatable: Python's and torch's random
generators are seeded before it runs, so `--shifts N` (the average of N passes over the track,
each shifted by a random offset of up to half a second) gives the same stems every run on the
same device.

    uv run --python 3.11.17 --with-requirements scripts/requirements-demucs.txt python scripts/demucs_seeded.py <seed> <demucs args…>
"""
import random
import sys

import torch

seed = int(sys.argv[1])
random.seed(seed)
torch.manual_seed(seed)
from demucs.separate import main  # noqa: E402

main(sys.argv[2:])
