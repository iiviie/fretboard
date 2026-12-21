import sys, numpy as np, soundfile as sf
from video_tabs.lead import transcribe
from video_tabs.notes import *
from run_lead import SRC
k=sys.argv[1]; y,sr=sf.read(SRC[k]); y=y.mean(1)
r=load(DATA/f"ref/{k}.json")["notes"]; est=transcribe(y,sr)
m=match(r,est); mr={i:j for i,j in m}; me={j for _,j in m}
rows=[(n["t"],f"REF {n['midi']} {n['sym']:9s} "+("ok" if i in mr else "MISSED")) for i,n in enumerate(r)]
rows+=[(n["t"],f"      extra {n['midi']} dur {n['off']-n['t']:.2f} att {n['attack']:.2f} conf {n['conf']:.2f} {'repick' if n['repick'] else ''}") for j,n in enumerate(est) if j not in me]
for t,s in sorted(rows): print(f"{t:6.2f} {s}")
