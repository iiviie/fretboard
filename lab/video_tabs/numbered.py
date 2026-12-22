"""numbered.py <clip...> : each neck strip, then redrawn with equal frets for its two best numberings (data/fr/numbered.png)."""
import sys,json,pickle
from look import *; from video_tabs.eye import *; from video_tabs.notes import *
pic=[]
for k in sys.argv[1:]:
    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); own=load(DATA/f"out_{k}.json")["notes"]
    s=d["strip"]; pr,lean=frets.profile(s,True); ed=frets.edges(s,lean); pic.append(cv2.resize(s,(1320,120))); print(k,"side",round(bridge_side(d),2))
    for j,q in enumerate(number_frets(d,own)[:9]):
        print("  ",round(q[0],2),"wires",round(q[1],2),"dots",round(q[2],2),"cost",round(q[3],2),"odd",round(q[8],2),[round(v,2) for v in q[5]],"hand",np.nanmedian(q[6],0).round(1))
        a=cv2.resize(frets.flat(s,q[5],lean,ed),None,fx=3,fy=3)
        for m in range(22): cv2.putText(a,str(m+1),(m*60+20,12),0,.4,(0,255,255) if m+1 in frets.DOTS else (160,160,160),1)
        if j<2: pic+=[a,np.zeros((4,1320,3),"uint8")]
cv2.imwrite(str(DATA/"fr/numbered.png"),np.vstack(pic))
