import sys,json,cv2,numpy as np,time
from look import *; from video_tabs.neck import *
k=sys.argv[1]; J=json.load(open(DATA/f"hands_out/{k}.json")); F=np.load(DATA/f"cache/{k}.frames.npy",mmap_mode="r"); out=[]
for i in np.linspace(len(F)*.2,len(F)*.8,4).astype(int):
    t0=time.time(); sc=min(1,900/max(F.shape[1:3])); g=cv2.resize(cv2.cvtColor(F[i],cv2.COLOR_BGR2GRAY),None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA)
    cs=[tips(q).mean(0)*sc for q in J["frames"][i]["hands"] if len(tips(q))] or [np.array([g.shape[1]*x,g.shape[0]*y]) for x in(.35,.5,.65) for y in(.35,.5,.65)]
    b=search(g,cs); print(k,i,round(b[0],1),"angle",np.rad2deg(b[2]).round(),"hw",round(b[3]),"shear",b[4],"bars",len(b[5]),b[5].round().astype(int).tolist(),f"{time.time()-t0:.1f}s",flush=True)
    s=warp(cv2.resize(F[i],None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA),b[1],b[2],b[3],np.hypot(*g.shape)*.5,W=70,shear=b[4])
    for x in b[5]: cv2.circle(s,(int(x+np.hypot(*g.shape)*.5),64),3,(0,255,0),-1)
    out.append(s)
cv2.imwrite(str(DATA/f"fr/l_{k}.jpg"),np.vstack(out))
