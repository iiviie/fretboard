import sys,json,pickle
from look import *; from video_tabs.eye import *; from video_tabs.notes import *; from video_tabs import neck
k=sys.argv[1]; pick=int(sys.argv[2]); times=list(map(float,sys.argv[3:]))
d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); r=load(DATA/f"ref/{k}.json")["notes"]
p=number_frets(d,[dict(t=n["t"],midi=n["midi"]) for n in r])[pick][5]; h=hand_at(d,p)
nk=pickle.load(open(DATA/f"cache/{k}.neck.pkl","rb")); F=np.load(DATA/f"cache/{k}.frames.npy",mmap_mode="r"); W_=96; out=[]
for t in times:
    i=int(t*10); f=cv2.resize(F[i],None,fx=nk["sc"],fy=nk["sc"],interpolation=cv2.INTER_AREA)
    s=neck.warp(cv2.warpAffine(f,nk["M"][i],(f.shape[1],f.shape[0]),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP),nk["c"],nk["t"],nk["hw"]*1.7,nk["half"],W=W_)
    for n in range(0,22):
        x=float(frets.law(p,n)); q=np.clip(d["lean"][0]*x+d["lean"][1],-.95,.95); cv2.line(s,(int(x-q*30),18),(int(x+q*30),78),(0,0,255) if n in(0,12) else (0,200,0),1)
    for m,hh in enumerate(d["joints"][i]):
        for x,y in hh: cv2.circle(s,(int(x),int(y)),2,[(255,255,0),(255,0,255)][m%2],-1)
    near=[n for n in r if n["t"]<=t<n["off"]]; cv2.putText(s,f"{t} hand {h[i].round(1)} ref "+" ".join(NAMES[n['string']]+str(n['fret']) for n in near),(5,90),0,.42,(0,255,255),1); out.append(s)
cv2.imwrite(str(DATA/f"fr/t_{k}.png"),cv2.resize(np.vstack(out),None,fx=1.5,fy=1.5))
