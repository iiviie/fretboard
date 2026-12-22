# a fresh machine, unattended. code is in /content/lab. progress: /content/boot.log
set -u; cd /content; export PYTHONPATH=/content/lab; Z=https://zenodo.org/api/records; H=https://huggingface.co/xavriley/midi-transcription-models/resolve/main; D=/root/datasets; N=$(nproc); say(){ echo "$(date +%T) $*"; }
get(){ mkdir -p "$(dirname "$2")"; for k in 1 2 3 4 5; do [ -f "$2" ] && return; aria2c -q -c -x 4 -s 4 -d "$(dirname "$2")" -o "$(basename "$2").tmp" "$1" && mv "$2.tmp" "$2"; sleep 3; done; say "MISSING $2"; }
(apt-get install -y -q aria2; pip install -q mido soundfile librosa beartype rotary_embedding_torch einops pyyaml; pip install -q -U gdown) > pip.log 2>&1; say tools
get $H/guitar-gaps.pth $D/models/riley/guitar-gaps.pth; get $H/guitar-fl.pth $D/models/riley/guitar-fl.pth; say weights
(python egdb_get.py > egdb.log 2>&1; say egdb; cd lab; JOBS=$((N/3)) python egdb.py eg 0 24 > /content/egshard.log 2>&1; say eg-takes) &
(for f in P1_techniques P2_techniques P1_singlenotes P2_singlenotes P1_scales P2_scales P1_chords P2_chords; do get $Z/14963133/files/$f.zip/content $D/guitar-techs/$f.zip; done; get $Z/3371780/files/annotation.zip/content $D/guitarset/annotation.zip; get $Z/3371780/files/audio_mono-pickup_mix.zip/content $D/guitarset/audio_mono-pickup_mix.zip; say guitars
 cd lab; python prepare_real.py gset tech > prep.log 2>&1; python make_strings.py > ms.log 2>&1; say prepared; touch /content/prepared; JOBS=$((N/3)) python make_amped.py g 100 40 > amped.log 2>&1; say g-takes) &
(cd lab; python split_gpu.py fetch > /content/fetch.log 2>&1; say splitter; until [ -f /content/prepared ] && [ $(ls data/synth/eg 2>/dev/null | wc -l) -gt 0 ]; do sleep 3; done; JOBS=$((N/3)) python split_gpu.py sp 0 60 20 > /content/split.log 2>&1; say split-takes) &
wait; say all
