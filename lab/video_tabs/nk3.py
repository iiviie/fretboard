import sys,json,cv2,numpy as np,time,pickle
from look import *; from video_tabs.neck import *
k=sys.argv[1]; t0=time.time(); J=json.load(open(DATA/f"hands_out/{k}.json")); F=np.load(DATA/f"cache/{k}.frames.npy")
sc=min(1,900/max(F.shape[1:3])); f=np.stack([cv2.resize(x,None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA) for x in F]); G=np.stack([cv2.cvtColor(x,cv2.COLOR_BGR2GRAY) for x in f])
T=[[tips(q)*sc for q in x["hands"] if len(tips(q))] for x in J["frames"]]
i0,b=reference(G,T); _,c,t,hw,sh,bp=b; size=np.hypot(*G.shape[1:]); half=size*.5
u=np.array([np.cos(t),np.sin(t)]); n=np.array([-u[1],u[0]])
q=lambda a,d:c+u*a+n*d
lo,hi=bp[0]-.12*size,bp[-1]+.12*size
band=np.zeros(G.shape[1:],"uint8"); cv2.fillPoly(band,[np.int32([q(lo,-1.8*hw),q(hi,-1.8*hw),q(hi,1.8*hw),q(lo,1.8*hw)])],255)
for h in T[i0]: cv2.circle(band,tuple(int(v) for v in h.mean(0)),int(.07*size),0,-1)
M,Q=track(G,i0,band); sel=np.flatnonzero(Q>.25)[::max(1,int((Q>.25).sum()/60))]
s=clean(f,M,c,t,hw*1.7,half,sel)
print(k,"ref",i0,"angle",round(np.rad2deg(t)),"hw",round(hw),"tracked",round(float((Q>.25).mean()),2),"q med",round(float(np.median(Q)),2),f"{time.time()-t0:.0f}s",flush=True)
pickle.dump(dict(i0=i0,c=c,t=t,hw=hw,sh=sh,M=M,Q=Q,sc=sc,half=half,strip=s),open(DATA/f"cache/{k}.neck.pkl","wb")); cv2.imwrite(str(DATA/f"fr/c_{k}.png"),s)
