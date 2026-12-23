"""Our own model on other guitars and players: the right string for given notes, and its own notes.   python exp_tabnet.py CKPT.pt[,CKPT.pt...] [rest]   (several: their mean)
True strings exist for the gt clips (player 3); for the named clips it is Astra's opinion."""
import sys,warnings; warnings.simplefilter("ignore"); import numpy as np,torch
from evaluate import clip,group,DEV,HG,TEST; from video_tabs import tabnet; from video_tabs.notes import *
K=[k for k in DEV if not k.endswith("_di")]+HG if "rest" not in sys.argv else [k for k in TEST if not k.endswith("_di")]; d="mps" if torch.backends.mps.is_available() else "cpu"; nets=[tabnet.load(c,d) for c in sys.argv[1].split(",")]; G={}
for k in K:
    y,sr,r,sp=clip(k); p=[tabnet.posteriors(n,y,sr) for n in nets]; p={q:np.mean([x[q] for x in p],0) for q in p[0]}; S=np.asarray(tabnet.strings(p,[dict(t=n["t"],off=n["off"],midi=n["midi"]) for n in r])); giv=float(np.mean([int(np.argmax(s))==n["string"] for s,n in zip(S,r)])); f=DATA/f"judge/guitab_{k}.npy"; o=[score(r,tabnet.decode(p,b),span=sp) for b in (.3,.4,.5)]; j=max(range(3),key=lambda i:o[i]["note"]["f"]); np.savez(DATA/f"judge/tab_{k}.npz",**{q:np.asarray(v,"float16") for q,v in p.items()}); G.setdefault(group(k),[]).append((giv,o[j]["note"]["f"],o[j]["tab"]["f"]))
print("%-12s right string given the notes | notes F | string and fret F"%""); [print("%-12s %.3f | %.3f | %.3f"%(g,*np.mean(v,0))) for g,v in G.items()]
