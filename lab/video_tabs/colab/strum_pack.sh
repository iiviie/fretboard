# on the Mac: everything the strum round needs on Colab, in one file. No reels, no test clips, no recordings: code, small weights, and today's big weights as
# the half that was trained (half precision).   bash colab/strum_pack.sh   -> data/strum_up.tgz    then: cd colab; python up.py ../data/strum_up.tgz /content/strum_up.tgz
set -e; cd "$(dirname "$0")/.."; mkdir -p data/up
uv run python - <<'P'
import torch, os; from pathlib import Path; from video_tabs import big
R = Path.home() / "datasets/models/riley"; L = Path("data/models")
for n, b in (("g3_5000", "guitar-gaps"), ("f1_5000", "guitar-fl")):
    a = big.load(str(R / f"{b}.pth")).state_dict(); c = big.load(str(L / f"{n}.pth")).state_dict(); d = {k: v.half() if v.is_floating_point() else v for k, v in c.items() if not torch.equal(a[k], v)}; torch.save(d, f"data/up/{n}.delta.pt")
    e = {**a, **{k: v.float() if v.is_floating_point() else v for k, v in d.items()}}; print(n, len(d), "tensors, %.0f MB," % (os.path.getsize(f"data/up/{n}.delta.pt") / 1e6), "largest rounding error %.1e" % max(float((e[k].float() - c[k].float()).abs().max()) for k in c))
P
tar czhf data/strum_up.tgz --exclude='__pycache__' *.py video_tabs/*.py models/audit.npz models/shapes.npz models/ear-b1.onnx models/ear-d1.onnx models/basic-pitch.onnx colab/strum.sh colab/egdb_get.py -C data up/g3_5000.delta.pt up/f1_5000.delta.pt -C models t2_10000.pt t1_20000.pt t3_18000.pt
ls -la data/strum_up.tgz; tar tzf data/strum_up.tgz | grep -vE '\.py$'
