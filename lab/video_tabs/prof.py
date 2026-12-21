import pickle,sys
from look import *; from video_tabs import frets
k=sys.argv[1]; d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); s=d["strip"]; pr,lean=frets.profile(s,True); ed=frets.edges(s,lean); print(k,s.shape,"lean",lean,"edges",[tuple(round(float(v),3) for v in e) for e in ed],"snug",frets.snug(s))
p=np.nan_to_num(pr); g=np.full((160,len(p),3),20,"uint8")
for x,v in enumerate(p): cv2.line(g,(x,159),(x,159-int(v*155)),(90,200,90),1)
c=s.copy(); H=96
for (a,b) in ed: cv2.line(c,(0,int(b)),(len(p),int(a*len(p)+b)),(0,0,255),1)
raw=frets.fit(pr)
for sc,q in raw[:4]:
    print(round(sc,2),[round(v,2) for v in q])
if len(sys.argv)>4:
    q=[float(v) for v in sys.argv[2:5]]
    for n in range(23):
        x=int(frets.law(q,n)); cv2.line(g,(x,0),(x,30),(0,255,255) if n in frets.DOTS else (255,255,255),1)
cv2.imwrite(str(DATA/"fr/prof.png"),cv2.resize(np.vstack([s,c,g]),None,fx=1.6,fy=1.6))
