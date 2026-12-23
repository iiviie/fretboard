# the board net on a fresh Colab machine, unattended: fonts, photographs, training. progress: /content/board.log
# code in /content/lab: train_board.py, video_tabs/boardnet.py, video_tabs/boardsynth.py.   nohup bash board.sh NAME STEPS [more for train_board.py] > /content/board.log 2>&1 &
# started again after a stop it goes on where it was: photographs are kept, training goes on from data/models/NAME_last.pt
set -u; cd /content/lab; export PYTHONPATH=/content/lab OMP_NUM_THREADS=1; NAME=$1; STEPS=$2; shift 2; say(){ echo "$(date +%T) $*"; }
apt-get update -q > /content/apt.log 2>&1; for f in fonts-liberation fonts-dejavu fonts-roboto fonts-open-sans fonts-lato fonts-oswald fonts-ebgaramond fonts-comfortaa; do apt-get install -y -q $f >> /content/apt.log 2>&1 || say "no $f"; done; python -c "import numba" 2>/dev/null || pip install -q numba; say "$(fc-list | wc -l) fonts, $(nproc) processors, $(nvidia-smi --query-gpu=name,memory.total --format=csv,noheader)"
for k in 1 2 3; do [ "$(ls /content/bg 2>/dev/null | wc -l)" -gt 11000 ] || python -m video_tabs.boardsynth photos /content/bg 12000; done; say "$(ls /content/bg | wc -l) photographs, $(du -sh /content/bg | cut -f1)"
python -m video_tabs.boardsynth time /content/bg
for k in 1 2 3 4 5 6; do python train_board.py "$NAME" "$STEPS" --photos /content/bg "$@" && { say done; break; }; say "stopped, going on"; sleep 15; done
