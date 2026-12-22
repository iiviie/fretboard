"""Recompute the cached look at a clip (cache/<clip>.eye.pkl), keeping the old one beside it."""
import sys,pickle,shutil,time
from look import *; from video_tabs import neck; from video_tabs.eye import study_frames
k=sys.argv[1]; t=time.time()
if k=="av1": F,H=np.load(DATA/"cache/av1.frames.npy"),json.load(open(DATA/"cache/av1.hands.json"))
else: F,H=np.load(DATA/f"cache/{k}.frames.npy"),json.load(open(DATA/f"hands_out/{k}.json"))["frames"]
c=DATA/f"cache/{k}.eye.pkl"
if c.exists(): shutil.copy(c,str(c)+".old")
if "tab" in sys.argv:   # exactly the frames tab.py uses, end cards cut off
    from video_tabs.views import cameras
    i=cameras(F)[0]; F,H=F[i],[H[j] for j in i]
from pathlib import Path; from video_tabs import watch
V={"killshot":"kill","reflections":"mx","zeher_yt":"0","zeher_ig":"1"}; R=watch.frames(Path.home()/f"Documents/Codex/2026-12-18/hey-can-you-give-me-the/work/{V[k]}.mp4"); y0,y1,x0,x1=watch.picture_box(R); R=R[:,y0:y1,x0:x1]
if "tab" in sys.argv: R=R[i]
assert R.shape==F.shape,(R.shape,F.shape)
d=study_frames(F,H,R); pickle.dump(d,open(str(c)+(sys.argv[3] if len(sys.argv)>3 else ""),"wb")); cv2.imwrite(str(DATA/f"fr/strip_{k}{sys.argv[3] if len(sys.argv)>3 else ""}.png"),d["strip"]); print(k,"angle",round(d["angle"],1),"track",d["Q"].mean().round(2),"worst tenth",np.percentile(d["Q"],10).round(2),"s",round(time.time()-t,1),flush=True)
