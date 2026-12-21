"""Look: the numbered fretboard, the hand and the reference fret, on the straightened neck of a few frames."""
import sys,json,pickle
from look import *; from video_tabs.eye import *; from video_tabs.notes import *
k=sys.argv[1]; pick=int(sys.argv[2]) if len(sys.argv)>2 else 0
d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); r=load(DATA/f"ref/{k}.json")["notes"]; d.pop("lean",None)
p=number_frets(d,[dict(t=n["t"],midi=n["midi"]) for n in r])[pick][5]; S=d["strip"].copy(); W=96
def grid(s):
    for n in range(0,22):
        x=law_(n); a,b=d["lean"]; q=np.clip(a*x+b,-.95,.95)
        cv2.line(s,(int(x-q*30),W//2-30),(int(x+q*30),W//2+30),(0,0,255) if n in(0,12) else (0,200,0),1)
        if n in(3,5,7,9,12,15,17): cv2.putText(s,str(n),(int((x+law_(n-1))/2)-5,12),0,.33,(0,255,255),1)
    return s
law_=lambda n: frets.law(p,n)
print(k,p,"lean",d["lean"]); cv2.imwrite(str(DATA/f"fr/g_{k}.png"),cv2.resize(np.vstack([d["strip"],grid(S)]),None,fx=1.6,fy=1.6))
