#!/bin/bash
# One reel, from its link to a tab, with every step the other reels got.   bash reel.sh https://www.instagram.com/reel/ID/
# Heavy steps run one after another, each ended when it takes over 5 GB. Everything stays in data/ on this machine. Stops at the first step that fails.
set -euo pipefail; cd "$(dirname "$0")"; export OMP_NUM_THREADS=2
id=$(sed -E 's#.*/(reel|reels|p)/([^/?]+).*#\2#' <<< "$1"); v=data/reels/$id.mp4; d=data/rsep/$id; L="python3 data/gpulock.py --max-wait-min 60 -- uv run python guard.py --gb 5 --"
step() { echo "== $1 ($(date +%T))"; }
step download; [ -f "$v" ] || yt-dlp -q --no-warnings --no-progress -f "bv*[height<=1920]+ba/b" --merge-output-format mp4 --write-info-json -o "data/reels/%(id)s.%(ext)s" "https://www.instagram.com/reel/$id/"
step split; if [ ! -f "$d/guitar.flac" ]; then
  mkdir -p "$d"; ffmpeg -nostdin -v error -y -i "$v" -vn -ar 44100 -ac 2 "$d/mix.wav"
  $L ~/htdemucs-rs/target/release/htdemucs-rs separate -n megaguitar --weights ~/htdemucs-rs/weights -o "$d" --mega-chunk-size 441000 "$d/mix.wav" > /dev/null 2> "$d/log"
  for s in no_guitar guitar; do ffmpeg -nostdin -v error -y -i "$d/megaguitar/mix/$s.wav" "$d/$s.flac"; done; ffmpeg -nostdin -v error -y -i "$d/mix.wav" "$d/mix.flac"; rm -r "$d/megaguitar" "$d/mix.wav"
fi
step hear;  $L uv run python reels_all.py hear "$id";  [ -f "data/heard7/$id.pkl" ]
step study; $L uv run python study_reels.py "$id";     [ -f "data/seen/$id.pkl" ]
step look;  $L uv run python reels_all.py look "$id";  [ -f "data/seen3/$id.pkl" ]
step write; uv run python reels_all.py write "$id"; echo; python3 -I -c "import json,sys; print(json.dumps(json.load(open(sys.argv[1]))['info'], indent=1, ensure_ascii=False))" "data/reels98/$id.json"; cat "data/reels98/$id.txt"
