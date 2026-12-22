"""python fetch.py NAME_STEP  -> data/models/<name>.pth on the Mac: the trained half in half precision, joined with the public weights here"""
import sys, os, json, base64, hashlib, subprocess, re
from co import ask
n = sys.argv[1]; base = sys.argv[2] if len(sys.argv) > 2 else "guitar-gaps"; H = os.path.dirname(os.path.abspath(__file__)); cid = open(os.path.join(H, os.environ.get("CELL", "cell2"))).read()
def cell(c, t=100):
    ask({"tool": "update_cell", "args": {"cellId": cid, "content": c}}); r = ask({"tool": "run_code_cell", "args": {"cellId": cid}, "timeout": t}); o = json.loads(r["content"][0]); return "".join("".join(x.get("text", "")) for x in o["outputs"])
i = cell(f'''import torch,sys,hashlib,base64,os
sys.path.insert(0,"/content/lab"); from video_tabs import big
a=big.load(os.path.expanduser("~/datasets/models/riley/{base}.pth")).state_dict(); b=torch.load("/content/lab/data/models/{n}.pth",map_location="cpu",weights_only=True); torch.save({{k:v.half() if v.is_floating_point() else v for k,v in b.items() if k in a and not torch.equal(a[k],v)}},"/content/out.pt"); B=open("/content/out.pt","rb").read(); S=base64.b64encode(B).decode(); print(len(B),len(S),hashlib.md5(B).hexdigest())'''); size, sl, md = i.split()[-3:]; s = ""; k = 0
while len(s) < int(sl): s += re.sub(r"\s", "", cell(f"print(S[{len(s)}:{len(s) + 2_000_000}])")); k += 1
b = base64.b64decode(s); assert hashlib.md5(b).hexdigest() == md, "damaged on the way"; open(os.path.join(H, f"{n}.pt"), "wb").write(b); print(n, len(b), "bytes in", k, "pieces, checksum fine")
