"""Add fingertips to a cached look: python refinger.py <clip>"""
import sys,pickle,time,numpy as np
from pathlib import Path
from video_tabs import watch,fingers
from video_tabs.notes import DATA
from video_tabs.views import cameras
V={"killshot":"kill","reflections":"mx","zeher_yt":"0","zeher_ig":"1"}; k=sys.argv[1]; t=time.time()
F=watch.frames(Path.home()/f"Documents/Codex/2026-12-18/hey-can-you-give-me-the/work/{V[k]}.mp4",side=1600); y0,y1,x0,x1=watch.picture_box(F); F,_=watch.brighten(F[:,y0:y1,x0:x1])
c=DATA/f"cache/{k}.eye.pkl"; d=pickle.load(open(c,"rb")); n=len(d["cut"]["M"]); r=time.time()
d["fingers"],jobs=fingers.find(F[:n],d,F.shape[2]/d["cut"]["frame"][1]); pickle.dump(d,open(c,"wb"))
print(k,F.shape,"looks",jobs,"frames with a hand %.2f, two %.2f"%tuple(np.mean([len(h)>=m for h in d["fingers"]]) for m in (1,2)),"read %.0fs find %.0fs"%(r-t,time.time()-r))
