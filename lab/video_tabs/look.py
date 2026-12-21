import sys, json, cv2, numpy as np
from video_tabs.watch import *
W=Path.home()/"Documents/Codex/2026-12-18/hey-can-you-give-me-the/work"
CLIP=dict(zeher_yt="0.mp4",zeher_ig="1.mp4",killshot="kill.mp4",reflections="mx.mp4",avivi="av.mp4")
if __name__=="__main__":
    k=sys.argv[1]; F=frames(W/CLIP[k]); y0,y1,x0,x1=picture_box(F); F,g=brighten(F[:,y0:y1,x0:x1]); H=hands(F)
    json.dump(dict(box=[int(v) for v in (y0,y1,x0,x1)],gamma=g,size=F.shape[1:3],frames=H),open(DATA/f"hands_out/{k}.json","w"))
    n=[len(x["hands"]) for x in H]; print(k,F.shape,"gamma",round(g,2),"frames",len(H),"1+ hand",sum(a>0 for a in n),"2+",sum(a>1 for a in n))
    im=[]
    for i in np.linspace(len(F)*.2,len(F)*.8,4).astype(int):
        a=F[i].copy()
        for j,q in enumerate(H[i]["hands"]):
            for p in q["pts"].values(): cv2.circle(a,(int(p[0]),int(p[1])),5,[(0,255,0),(0,0,255),(255,255,0),(255,0,255)][j%4],-1)
        im.append(cv2.resize(a,(int(a.shape[1]*420/a.shape[0]),420)))
    cv2.imwrite(str(DATA/f"fr/h_{k}.jpg"),np.hstack(im))
