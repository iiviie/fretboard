# our own eye learns from real acoustic and classical necks on a fresh Colab machine (L4).  bash guifir.sh prep   then, with /content/guifir_pack.pkl there:  bash guifir.sh train
# three times: without half of the channels, without the other half (what is claimed for a channel comes from the one that never saw it), and from all of them (for use). progress: /content/guifir.log
cd /content/lab; export PYTHONPATH=/content/lab OMP_NUM_THREADS=1; say(){ echo "$(date +%T) $*"; }
if [ "$1" = prep ]; then
  apt-get update -q > /content/apt.log 2>&1; for f in fonts-liberation fonts-dejavu fonts-roboto fonts-open-sans fonts-lato fonts-oswald fonts-ebgaramond fonts-comfortaa; do apt-get install -y -q $f >> /content/apt.log 2>&1 || say "no $f"; done; python -c "import numba" 2>/dev/null || pip install -q numba
  for k in 1 2 3; do [ "$(ls /content/bg 2>/dev/null | wc -l)" -gt 11000 ] || python -m video_tabs.boardsynth photos /content/bg 12000; done; say "PREP DONE, $(ls /content/bg | wc -l) photographs, $(fc-list | wc -l) fonts"; exit
fi
STEPS=${2:-4000}; run(){ [ -f data/models/$1_$STEPS.pt ] && return; for k in 1 2 3; do say "training $1 (left out: ${2:-nothing})"; python train_guifir.py data/models/b1_14000_full.pt data/models/$1 $STEPS /content/guifir_pack.pkl --leave "$2" && return; say "stopped, going on"; sleep 10; done; say "FAILED $1"; exit 1; }
run gA WYBM; run gB VSNUJ; run gC ""; say "ALL TRAINED"
