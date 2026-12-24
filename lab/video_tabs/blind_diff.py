"""What a change of the numbering did to the 98 reels: necks whose numbers moved, against the readers where they know.   python blind_diff.py BEFORE_DIR AFTER_DIR"""
import sys,json,numpy as np; from pathlib import Path; from video_tabs import frets; from video_tabs.notes import DATA; import blind_kit as b
A={}
for f in sorted((DATA/"judge").glob("blind_*_readers.json")):
    for r in json.loads(f.read_text()):
        for s in r["sheets"]: A.setdefault(s["sheet"],[]).append(s)
def truth(k):
    q=A.get(k,[]); v=[{a["letter"]:a["fret"] for a in s["anchors"]} for s in q]; both=[x for x in v[0] if x in v[1]] if len(v)==2 else []
    if len(both)>=2 and all(v[0][x]==v[1][x] for x in both) and all(s["confidence"] in("certain","likely") for s in q): return {**v[1],**v[0]}
    return "none" if q and not any(s["is_neck"] for s in q) else None
def verdict(k,c):
    t=truth(k)
    if "law" not in c: return "silent" if t!="none" else "silent, rightly"
    if t is None: return "?"
    if t=="none": return "FALSE NECK"
    a,e=b.off(c["law"],k,t); return "right" if abs(a)<.7 and e<.9 else "WRONG %+.0f"%a
P,Q=(Path(DATA/x) for x in sys.argv[1:3]); from collections import Counter; N={0:Counter(),1:Counter()}; moved=0
for f in sorted(Q.glob("*.json")):
    if not (P/f.name).exists(): continue
    I=[{c["camera"]:c for c in json.loads((d/f.name).read_text())["info"]["cameras"]} for d in (P,Q)]; S=[json.loads((d/f.name).read_text())["info"]["frets"] for d in (P,Q)]
    for c in sorted(set(I[0])|set(I[1])):
        k=f"{f.stem}_{c}"; x,y=(i.get(c,{}) for i in I); vx,vy=verdict(k,x),verdict(k,y)
        for n,(v,z) in enumerate(((vx,x),(vy,y))):
            if truth(k) is not None: N[n][v.split()[0]+(" sure" if z.get("sure") else "")]+=1
        g=np.linspace(150,850,8); same="law" in x and "law" in y and np.abs(np.median(frets.inverse(x["law"],g)-frets.inverse(y["law"],g)))<.3
        if not same and ("law" in x or "law" in y): moved+=1; print("%-16s %-14s chance %s -> %-14s chance %s   reel: %s -> %s"%(k,vx,x.get("chance"),vy,y.get("chance"),*S))
print(moved,"necks moved | where readers know, before:",dict(N[0]),"| after:",dict(N[1]))
