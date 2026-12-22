import sys; sys.path.insert(0,".")
import pickle,numpy as np,cv2
from video_tabs import eye,frets
from video_tabs.notes import *
np.set_printoptions(suppress=True,linewidth=190); out=[]
T={"killshot":(-279.5,167.2,-.67),"reflections":(702.2,287.2,.73),"zeher_yt":(-1735.7,475.8,3.0),"zeher_ig":(-301.1,579.2,.8)}
for k in sys.argv[1:]:
    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); s=d["strip"]; pr,lean=frets.profile(s,True); ed=frets.edges(s,lean); free=eye.clear_share(d)
    C=frets.laws(s,free=free); print(k,"strip",s.shape,"candidates",len(C),"top dots",sorted([(round(float(c[1]),2),np.round(c[2],1).tolist()) for c in C],reverse=True)[:4])
    p=T[k] or C[0][2]
    for q in (p,sorted(C,key=lambda c:-c[1])[0][2]):
        print("  law",np.round(q,2).tolist(),"score",round(frets.read_dots(s,q,lean,ed,pr,free),2)); L=frets.read_dots.last; print("   last polarity",L[0]); print("   fret",L[1]); print("   dot ",L[2]); print("   pair",L[3]); print("   sure",L[4],"top",L[5])
        f=frets.flat(s,q,lean,ed,0,22); f=cv2.resize(f,(1320,120)); [cv2.putText(f,str(n+1),(n*60+20,14),0,.45,(0,255,255),1) for n in range(22)]; out.append(f)
cv2.imwrite("data/fr/dots.png",np.vstack(out))
