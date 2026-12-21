import sys,json,cv2,numpy as np
from look import *; from video_tabs.neck import *
for k in sys.argv[1:]:
    J=json.load(open(DATA/f"hands_out/{k}.json")); F=frames(W/CLIP[k]); y0,y1,x0,x1=J["box"]; F,_=brighten(F[:,y0:y1,x0:x1]); np.save(DATA/f"cache/{k}.frames.npy",F)
    out=[]
    for i in np.linspace(len(F)*.2,len(F)*.8,5).astype(int):
        g=cv2.cvtColor(F[i],cv2.COLOR_BGR2GRAY); pts=[p[:2] for q in J["frames"][i]["hands"] for p in q["pts"].values()]
        if not pts: pts=[[F.shape[2]/2,F.shape[1]/2]]
        a=axis(g,pts); print(k,i,None if a is None else (a[0].round(),np.rad2deg(np.arctan2(*a[1][::-1])).round(1),round(a[2])),[q["side"] for q in J["frames"][i]["hands"]])
        if a: out.append(strip(F[i],a,1400,90,1.25)[0])
    cv2.imwrite(str(DATA/f"fr/s_{k}.jpg"),np.vstack(out))
