# on the Mac: judge new listeners against what strum_train.py's docstring asks for. Turns of 7 minutes through gpulock, one ticket each; goes on where it was.
# bash colab/strum_judge.sh TAG BIG,BIG TAB[,TAB...]      e.g.  gs   data/models/gs_1500.pth,data/models/live/f.pth   data/models/live/tab.pt         (one network exchanged)
#                                                              new  data/models/gs_1500.pth,data/models/fs_1500.pth   t2s_3000,t1s_3000,t3s_3000     (all of them)
set -e; cd "$(dirname "$0")/.."; T=$1; B=$2; Q=$3; L=data/gpulock.py                 # runs one heavy job at a time on this machine
if [[ $Q != *.pt ]]; then d=data/models/set_$T; mkdir -p $d; i=0; for q in ${Q//,/ }; do ln -sf ../$q.pt $d/tab$([ $i = 0 ] || echo _$i).pt; i=$((i+1)); done; Q=$d/tab.pt; fi  # hear.py takes notes from the mean of all, strings from the first
for only in egdb_strums gen egdb_lines old real; do for k in 1 2 3 4 5 6; do
  python3 $L --max-wait-min 240 --min-disk-gb 20 -- uv run python strum_dev.py hear $T --minutes 7 --only $only --big "$B" --tab "$Q" > data/strumdev/judge_$T.log 2>&1; grep -q "all done" data/strumdev/judge_$T.log && break; done; uv run python strum_dev.py score now $T --by --only $only | cut -c1-135; done
