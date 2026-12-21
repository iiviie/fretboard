import pickle
from look import *; from video_tabs.eye import *; from video_tabs.notes import *; from video_tabs import views
A=load(DATA/"ref/avivi_g1.json")["notes"]; o=json.load(open(DATA/"tab/avivi/tab.json"))["notes"]
n,seen=pickle.load(open(DATA/"tab/avivi/seen.pkl","rb")); idx=seen[0][0]; d=pickle.load(open(DATA/"cache/av1.eye.pkl","rb"))
at={int(f):i for i,f in enumerate(idx)}; det=[dict(x,t=at[int(x["t"]*10)]/10) for x in o if int(x["t"]*10) in at]; print("side",bridge_side(d),pairs(d))
R=number_frets(d,det); pr,lean=frets.profile(d["strip"],True); ed=frets.edges(d["strip"],lean); pic=[]
for q in R[:3]:
    print(round(q[0],2),"wires",round(q[1],2),"dots",round(q[2],2),"cost",round(q[3],2),[round(v,2) for v in q[5]],"hand",np.nanmedian(q[6],0).round(1))
    a=cv2.resize(frets.flat(d["strip"],q[5],lean,ed),None,fx=3,fy=3)
    for m in range(22): cv2.putText(a,str(m+1),(m*60+20,12),0,.4,(0,255,255) if m+1 in frets.DOTS else (160,160,160),1)
    pic+=[a,np.zeros((4,1320,3),"uint8")]
cv2.imwrite(str(DATA/"fr/av1_flat.png"),np.vstack(pic))
