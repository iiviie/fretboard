# on the Mac, while the machine is connected: bring a trained listener home and join it with the public weights.   bash colab/strum_fetch.sh gs_1500 | fs_1500 | t2s_3000 ...
set -e; cd "$(dirname "$0")"; n=$1; export CELL=${CELL:-cell2}
case $n in
  t*) python3 raw.py /content/lab/data/models/$n.pt ../data/models/$n.pt;;
  *) b=guitar-gaps; [ "${n:0:1}" = f ] && b=guitar-fl; python3 fetch.py $n $b; cd ..; uv run python - $n $b <<'P'
import sys, torch; from pathlib import Path; from video_tabs import big
n, b = sys.argv[1:]; s = big.load(str(Path.home() / f"datasets/models/riley/{b}.pth")).state_dict(); d = torch.load(f"colab/{n}.pt", map_location="cpu", weights_only=True); s.update({k: v.float() if v.is_floating_point() else v for k, v in d.items()}); torch.save(s, f"data/models/{n}.pth"); print("saved data/models/%s.pth, %d tensors changed" % (n, len(d)))
P
  ;;
esac
