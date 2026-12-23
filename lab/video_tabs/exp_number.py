"""How often is the neck numbered right? Against the true fret numbers read by two AI agents, working apart, from the neck sheets (data/necks/truth.json).
python exp_number.py old|sharp ..."""
import os,sys,json,pickle,copy,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import eye,frets,watch,views; from video_tabs.notes import DATA
N=DATA/"necks"
def heard(k):
    f=DATA/f"heard6/{k}.pkl"
    if f.exists(): return sorted([dict(t=n["t"],midi=n["midi"],how=n.get("how","pick")) for _,ns in pickle.load(open(f,"rb"))[0] for n in ns],key=lambda n:n["t"])      # as tab.py hears it now, one guitar in stereo only once
    f=DATA/f"tab/reel_{k}/tab.json"; q=json.loads(f.read_text())["notes"] if f.exists() else [n for p in json.loads((DATA/f"heard/{k}.json").read_text())["parts"] for n in p["notes"]]
    return sorted([dict(t=n["t"],midi=n["midi"],how=n.get("how","pick")) for n in q],key=lambda n:n["t"])
def study(key,how):
    k,c=key.rsplit("_",1); idx,d=pickle.load(open(DATA/f"seen/{k}.pkl","rb"))[1][int(c)]; d=dict(d)
    if how!="old": s=cv2.imread(str(N/f"{key}.sharp.png")); d["strip"]=cv2.resize(s,(d["strip"].shape[1],d["W"]),interpolation=cv2.INTER_AREA); d.pop("lean",None)
    at={int(f):i for i,f in enumerate(idx)}; ns=[dict(x,t=at[int(x["t"]*watch.FPS)]/watch.FPS+(x["t"]*watch.FPS)%1/watch.FPS) for x in heard(k) if int(x["t"]*watch.FPS) in at]; return d,ns
def off(law,key,truth):
    """how many frets this numbering is off, and how unevenly (a wrong ladder rather than a wrong count)"""
    w=json.loads((N/f"{key}.json").read_text())["wires"]; e=np.array([frets.inverse(law,w[a])-f for a,f in truth.items() if a in w]); return float(np.median(e)),float(np.abs(e-np.median(e)).max())
def one(a):
    cv2.setNumThreads(1); key,how,tr=a
    try:
        d,ns=study(key,how); R=eye.number_frets(d,ns); return key,how,[(round(float(r[0]),3),*off(r[5],key,tr),round(float(r[1]),2),round(float(r[2]),2),round(float(r[3]),2),round(float(r[8]),2),[float(v) for v in r[5]]) for r in R]
    except Exception as e: return key,how,repr(e)
if __name__=="__main__":
    T=json.loads((N/os.environ.get("TRUTH","truth.json")).read_text()); J=[(k,h,T[k]["frets"]) for h in sys.argv[1:] for k in T if T[k]["frets"]]
    with ProcessPoolExecutor(3) as ex: R=list(ex.map(one,J))
    pickle.dump(R,open(DATA/"judge/number.pkl","wb"))
    for h in sys.argv[1:]:
        Q=[r for r in R if r[1]==h]; good=0
        for k,_,r in Q:
            if isinstance(r,str) or not r: print(h,k,r); continue
            ok=[i for i,x in enumerate(r) if abs(x[1])<.7 and x[2]<.9]; good+=0 in ok; m=r[1][0]-r[0][0] if len(r)>1 else 9; print("%-6s %-16s off %+5.1f (uneven %.1f) margin %.2f  right one at place %s  | wires %.2f dots %.2f cost %.2f wood %.2f"%(h,k,r[0][1],r[0][2],m,ok[0]+1 if ok else "-",*r[0][3:7]))
        print(h,"right:",good,"of",len(Q))
