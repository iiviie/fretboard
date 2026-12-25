#!/bin/bash
# One reel, from its link to a tab, with every step the other reels got.   bash reel.sh https://www.instagram.com/reel/ID/
# Sound and picture are read side by side, all of it together ended when it takes over 5 GB. Everything stays in data/ on this machine. Stops at the first step that fails.
set -euo pipefail; cd "$(dirname "$0")"; export OMP_NUM_THREADS=2
id=$(sed -E 's#.*/(reel|reels|p)/([^/?]+).*#\2#' <<< "$1"); v=data/reels/$id.mp4
step() { echo "== $1 ($(date +%T))"; }
step download; [ -f "$v" ] || yt-dlp -q --no-warnings --no-progress -f "bv*[height<=1920]+ba/b" --merge-output-format mp4 --write-info-json -o "data/reels/%(id)s.%(ext)s" "https://www.instagram.com/reel/$id/"
step "sound and picture"; python3 data/gpulock.py --max-wait-min 60 -- uv run python guard.py --gb 5 -- uv run python reels_all.py fresh "$id"
step write; uv run python reels_all.py write "$id"; echo; python3 -I -c "import json,sys; print(json.dumps(json.load(open(sys.argv[1]))['info'], indent=1, ensure_ascii=False))" "data/reels98/$id.json"; cat "data/reels98/$id.txt"
