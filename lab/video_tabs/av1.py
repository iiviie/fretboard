import pickle
from look import *; from video_tabs import views,neck
F=frames(W/CLIP["avivi"]); y0,y1,x0,x1=picture_box(F); F,_=brighten(F[:,y0:y1,x0:x1]); idx=views.cameras(F)[0]; f=F[idx]; H=hands(f)
np.save(DATA/"cache/av1.frames.npy",f); json.dump(H,open(DATA/"cache/av1.hands.json","w"))
print(f.shape,"hands per frame",np.bincount([len(h["hands"]) for h in H]))
im=[]
for i in np.linspace(5,len(f)-5,5).astype(int):
    a=f[i].copy()
    for j,q in enumerate(H[i]["hands"]):
        for p in q["pts"].values(): cv2.circle(a,(int(p[0]),int(p[1])),7,[(0,255,0),(0,0,255),(255,255,0)][j%3],-1)
    im.append(cv2.resize(a,None,fx=600/a.shape[0],fy=600/a.shape[0]))
cv2.imwrite(str(DATA/"fr/av1.jpg"),np.hstack(im))
