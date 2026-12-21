import sys, numpy as np, soundfile as sf
from video_tabs.bp import posteriors
from video_tabs.notes import *
from run_lead import SRC
from base import decode
for k in sys.argv[1:]:
    y,sr=sf.read(SRC[k]); y=y.mean(1); p=posteriors(y/abs(y).max(),sr)
    for ref in ([k] if k!="avivi" else ["avivi_g1","avivi_g2"]):
        r=load(DATA/f"ref/{ref}.json")["notes"]; sp=(r[0]["t"]-.1,r[-1]["off"])
        print(ref, [(a,score(r,decode(p,a,.3),span=sp)["note"]) for a in (.3,.45,.6)],flush=True)
