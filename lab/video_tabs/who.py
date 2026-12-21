"""Frames at reference notes, cut to the neck, with my fret grid; title says what the reference claims and where I see the hand."""
import pickle,sys
from look import *; from video_tabs.eye import *; from video_tabs.notes import *
k=sys.argv[1]; d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); r=load(DATA/f"ref/{k}.json")["notes"]; F=np.load(DATA/f"cache/{k}.frames.npy")
R=number_frets(d,[dict(t=n["t"],midi=n["midi"]) for n in r]); p,h=R[0][5],R[0][6]; print(len(r),"notes; ref frets",[n["fret"] for n in r][:60])
import collections; e=[h[min(len(h)-1,int(n["t"]*10))].mean()-n["fret"] for n in r]; print("offset by note",np.round(e,1))
C=d["cut"]; up=np.diag([1,1/2.2,1]); L=C["L"]
def V(f,i):
    o=np.array([[1,0,0],[0,1/2.2,-20],[0,0,1]]); m=(np.vstack([C["M"][i],[0,0,1]])@C["A"]@o)[:2]*C["fx"]
    return cv2.warpAffine(f,m,(L,300),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP)
V=V; out=[]
for t in [float(x) for x in sys.argv[2:]]:
    n=min(r,key=lambda n:abs(n["t"]-t)); i=min(len(F)-1,int(round((n["t"]+.03)*10))); s=V(F[i],i)
    for m in range(23):
        x=frets.law(p,m)
        if 0<=x<s.shape[1]: cv2.line(s,(int(x),0),(int(x),8),(0,255,255),1); cv2.putText(s,str(m),(int(x)-14,s.shape[0]-3),0,.35,(0,255,0),1)
    for q in d["joints"][i]:
        for z in q: cv2.circle(s,(int(z[0]),int((z[1]+20)*2.2)),3,(0,0,255),-1)
    cv2.putText(s,f"{n['t']:.2f}s ref string {n['string']} fret {n['fret']}  seen {h[i].round(1)}",(8,22),0,.5,(255,255,255),1); out.append(s)
cv2.imwrite(str(DATA/"fr/who.png"),np.vstack(out))
