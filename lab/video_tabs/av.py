import json,pickle
from look import *; from video_tabs import views; from video_tabs.eye import *; from video_tabs.notes import *
A=load(DATA/"ref/avivi_g1.json")["notes"]; B=load(DATA/"ref/avivi_g2.json")["notes"]; o=json.load(open(DATA/"tab/avivi/tab.json"))["notes"]
for nm,r,g in (("g1",A,"left"),("g2",B,"right"),("both",sorted(A+B,key=lambda n:n["t"]),None)):
    s=score(r,[n for n in o if g is None or n.get("guitar",g)==g],span=(r[0]["t"]-.1,r[-1]["off"])); print(nm,"note",s["note"],"8va",s["octave"]["f"],"tab",s["tab"])
print("frets used g1",np.percentile([n["fret"] for n in A],[0,10,50,90,100]),"g2",np.percentile([n["fret"] for n in B],[0,10,50,90,100]))
n,seen=pickle.load(open(DATA/"tab/avivi/seen.pkl","rb")); pic=[]
for (idx,d) in seen:
    at={int(f):i for i,f in enumerate(idx)}; own=[dict(t=at[int(x["t"]*10)]/10,midi=x["midi"]) for x in A if int(x["t"]*10) in at]
    det=[dict(x,t=at[int(x["t"]*10)]/10) for x in o if int(x["t"]*10) in at]
    print("cam",len(idx),"side",round(bridge_side(d),2),"pairs",pairs(d))
    pr,lean=frets.profile(d["strip"],True); ed=frets.edges(d["strip"],lean); pic.append(cv2.resize(d["strip"],(1320,int(96*1320/d["strip"].shape[1]))))
    for tag,ns in (("heard",det),("astra",own)):
        R=number_frets(d,ns)
        for q in R[:3]: print("  ",tag,round(q[0],2),"wires",round(q[1],2),"dots",round(q[2],2),"cost",round(q[3],2),[round(v,2) for v in q[5]],"hand",np.nanmedian(q[6],0).round(1))
        a=cv2.resize(frets.flat(d["strip"],R[0][5],lean,ed),None,fx=3,fy=3)
        for m in range(22): cv2.putText(a,str(m+1),(m*60+20,12),0,.4,(0,255,255) if m+1 in frets.DOTS else (160,160,160),1)
        pic+=[a,np.zeros((4,1320,3),"uint8")]
cv2.imwrite(str(DATA/"fr/av_flat.png"),np.vstack(pic))
