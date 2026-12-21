printf "av1\nkillshot\nreflections\nzeher_yt\nzeher_ig\n" | xargs -P3 -n1 uv run python redo.py; uv run python strips.py
for k in reflections zeher_yt killshot zeher_ig; do uv run python nk5.py $k > data/nk5_$k.txt 2>&1 & done; uv run python av1n.py; wait
for k in zeher_yt zeher_ig killshot reflections; do head -${1:-5} data/nk5_$k.txt|cut -c1-225; done
