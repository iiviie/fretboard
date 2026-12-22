import pickle,numpy as np
from video_tabs.notes import *; from video_tabs.eye import *
def rep(k,d):
    W,L=d["W"],d["strip"].shape[1]; a=[];b=[]
    for row in d["joints"]:
        xs=sorted(np.median(h[:,0]) for h in row if -.6*W<np.median(h[:,1])<1.6*W); 
        if len(xs)>=2 and xs[-1]-xs[0]>.06*L: a.append(xs[0]); b.append(xs[-1])
    s=lambda v:np.subtract(*np.percentile(v,[90,10])) if len(v)>5 else -1
    print(f"{k:14s} side {bridge_side(d):+.2f} pairs {len(a)}/{len(d['joints'])} travel left {s(a):.0f} right {s(b):.0f}  medians {pairs(d)}")
for k in ("killshot","reflections","zeher_yt","zeher_ig","av1"): rep(k,pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")))
for k in ("killshot","reflections","zeher_yt","zeher_ig"):
    for i,(idx,d) in enumerate(pickle.load(open(DATA/f"tab/{k}/seen.pkl","rb"))[1]): rep("tab "+k,d)
