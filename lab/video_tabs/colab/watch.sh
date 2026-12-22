# watch.sh STEP : waits for the check at STEP, prints it, fetches the weights
cd "$(dirname "$0")"; export CELL=cell2
for i in $(seq 200); do o=$(python3 run.py s3.py 60 2>&1); echo "$o" | grep -q "^STEP .* $1 checked" && break; echo "$o" | grep -qE "OutOfMemory|RuntimeError|out of memory" && break; sleep 120; done
echo "$o" | tail -12; python3 fetch.py g2_$1 && cd /Users/divyansh/guitar-tabs/.claude/worktrees/video-tabs/lab/video_tabs && uv run python - $1 <<'P'
import torch,sys; from pathlib import Path; from video_tabs import big
H="/private/tmp/claude-503/s/030953949433/scratchpad/colab/"; n=big.load(str(Path.home()/"datasets/models/riley/guitar-gaps.pth")); s=n.state_dict(); d=torch.load(H+f"g2_{sys.argv[1]}.pt",weights_only=True); s.update({k:v.float() if v.is_floating_point() else v for k,v in d.items()}); torch.save(s,f"data/models/g2_{sys.argv[1]}.pth"); print("saved",len(d),"tensors")
P
