"""python seal.py FOLDER: takes the sealed test part out of a copy of GuiFiR, clips and labels, before anybody can look."""
import csv, pathlib, sys
at = pathlib.Path(sys.argv[1])
part = {r["clip_id"]: r["split"] for r in csv.DictReader(open(at / "metadata/split.csv"))}
sealed = {k for k, v in part.items() if v not in ("train", "val")}
gone = [f.unlink() for f in at.rglob("*.mp4") if f.stem in sealed or f.stem not in part]
(at / "annotations/guifir_test_coco_anno_box.jsonl").unlink()
left = {f.stem for f in at.rglob("*.mp4")}
assert len(sealed) >= 100 and not left & sealed and len(left) > 600, (len(sealed), len(left))
print(len(gone), "clips taken out,", len(left), "left")
