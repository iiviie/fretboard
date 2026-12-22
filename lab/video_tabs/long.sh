#!/bin/sh
# Stage 2: 3200 takes on top of set c, then the long run. Stops if the disk would drop under 12 GB.
cd "$(dirname "$0")" || exit 1
free=$(df -g . | tail -1 | awk '{print $4}'); [ "$free" -ge 17 ] || { echo "only $free GB free, stopping"; exit 1; }
.venv/bin/python make_data.py d 3200 20000000 && .venv/bin/python train.py b1 20000 c d --init data/models/s1.pt --lr 1.5e-3 --every 2000
