import sys,pickle
from look import *; from video_tabs.eye import *; from video_tabs.notes import *
out=[]
for k in sys.argv[1:]:
    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); r=load(DATA/f"ref/{k}.json")["notes"]
    R=number_frets(d,[dict(t=n["t"],midi=n["midi"]) for n in r]); pr,lean=frets.profile(d["strip"],True); ed=frets.edges(d["strip"],lean); print(k,"edges",ed)
    for q in R[:2]:
        a=cv2.resize(frets.flat(d["strip"],q[5],lean,ed),None,fx=3,fy=3,interpolation=cv2.INTER_LINEAR)
        for n in range(22): cv2.putText(a,str(n+1),(n*60+20,12),0,.4,(0,255,255) if n+1 in frets.DOTS else (160,160,160),1)
        out+=[a,np.zeros((4,a.shape[1],3),"uint8")]
cv2.imwrite(str(DATA/"fr/flat.png"),np.vstack(out))
