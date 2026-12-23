"""The reels by what the pipeline expects of itself.   python reels_table.py"""
import json,re,numpy as np
from video_tabs.notes import DATA
R=[]
for f in sorted((DATA/"heard").glob("*.json")):
    d=json.loads(f.read_text()); i=DATA/f"reels/{f.stem}.info.json"; c=re.sub(r"\s+"," ",(json.loads(i.read_text()).get("description") or "")) if i.exists() else ""; P=[p for p in d["parts"] if p["notes"]]
    if not P: R.append((0,f.stem,0,0,len(d["parts"]),c)); continue
    n=sum(len(p["notes"]) for p in P); R.append((sum(p["expect"]*len(p["notes"]) for p in P)/n,f.stem,n,n/d["seconds"],len(d["parts"]),c))
R.sort(reverse=True); e=np.array([r[0] for r in R]); print(len(R),"reels; expected score: median %.2f;"%np.median(e)," ".join("%s %d"%(n,((e>=a)&(e<b)).sum()) for n,a,b in ((".85 and over",.85,2),(".75-.85",.75,.85),(".65-.75",.65,.75),("under .65",0,.65)))); print("two guitars:",sum(r[4]>1 for r in R),"reels, median %.2f against %.2f"%(np.median([r[0] for r in R if r[4]>1] or [0]),np.median([r[0] for r in R if r[4]==1])))
for r in R[:14]+[None]+R[-14:]: print("  ..." if r is None else "  %.2f %s %4d notes %.1f/s %s| %s"%(r[0],r[1],r[2],r[3],"two guitars " if r[4]>1 else "",r[5][:62]))
x=np.array([[r[0],r[3]] for r in R if r[2]]); print("busier reels are harder: correlation of expected score with notes a second %.2f"%np.corrcoef(x.T)[0,1])
