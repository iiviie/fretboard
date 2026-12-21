import sys
from look import *
for k in ("avivi","killshot","reflections","zeher_yt","zeher_ig"):
    F=frames(W/CLIP[k],side=160); g=np.stack([cv2.cvtColor(f,cv2.COLOR_BGR2GRAY) for f in F]).astype("float32")
    d=np.abs(np.diff(g,axis=0)).mean((1,2)); base=np.median(d)+.5
    c=np.flatnonzero((d>6*base)&(d>4))+1; print(k,len(F),"median",round(float(np.median(d)),2),"cuts",[(round(i/10,1),round(float(d[i-1]),1)) for i in c],"largest",np.sort(d)[-5:].round(1))
