import sys,cv2,pickle,numpy as np
from look import *; from video_tabs.frets import *
k=sys.argv[1]; d=pickle.load(open(DATA/f"cache/{k}.neck.pkl","rb")); s=d["strip"]; pr=profile(s); R_=fit(pr)
for sc,p in R_[:6]: print(k,round(sc,2),"nut",round(p[0]),"12th",round(p[1]),"persp",round(p[2],2))
v=[s.copy() for _ in range(2)]
for j in range(2):
    for n in range(0,21):
        x=int(law(R_[j][1],n)); cv2.line(v[j],(x,70),(x,95),(0,255,0) if n not in(0,12) else (0,0,255),1)
plot=np.zeros((40,s.shape[1],3),"uint8")
for x,a in enumerate(pr): cv2.line(plot,(x,39),(x,39-int(a*38)),(200,200,200),1)
cv2.imwrite(str(DATA/f"fr/f_{k}.png"),np.vstack([*v,plot]))
