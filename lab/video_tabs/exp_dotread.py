"""Variants of the dot reader (count.start) on kept ladders, against the true numbers.   python exp_dotread.py necks|necks2|film [again]"""
import os,sys,json,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import count; from video_tabs.notes import DATA; from exp_count import off
T=json.loads((DATA/"necks/truth.json").read_text()); V={"as before":(False,None),"stray":(True,None),"narrow":(False,(8.,22.)),"both":(True,(8.,22.)),"both, 6-16":(True,(6.,16.)),"both, 10-30":(True,(10.,30.))}
def lad(a): k,w=a; cv2.setNumThreads(1); return k,count.ladder(cv2.imread(str(DATA/w/f"{k}.sharp.png")))
def one(a):
    k,w,(G,lean,ed)=a; cv2.setNumThreads(1); pic=cv2.imread(str(DATA/w/f"{k}.sharp.png")); t=T[k]["frets"]; o={}; L=[(v,p,run,count.cells(pic,p,run,lean,ed)) for v,p,run in G if v>=G[0][0]-.3]
    for name,(st,nar) in V.items():
        count.STRAY,count.NARROW=st,nar; q=[]
        for v,p,run,C in L:
            a_,b_=count.ends(p,run)
            for z,s,M,y in count.start(C): lo,hi=run[0]+s,run[1]+s; e=(.8*(lo in (0,1))-.3*(lo>3))*a_+b_*count.END.get(hi,count.END.get(hi-1,-.6 if hi>25 else -1.5)); q.append((2.15*z+6.41*v+.77*e,z,off((*p,float(s)),k,t)))
        ok=lambda c:abs(c[2][0])<.7 and c[2][1]<.9; q.sort(key=lambda c:-c[0]); r=[i for i,c in enumerate(q) if ok(c)]; best=max([c[0] for c in q if ok(c)],default=-99); rest=max([c[0] for c in q if not ok(c)],default=-99); o[name]=(r[0] if r else 99,best-rest if r else -9.)
    return k,o
if __name__=="__main__":
    w=sys.argv[1]; f=DATA/f"judge/ladders_{w}.pkl"; K=[k for k in T if T[k].get("frets") and (DATA/w/f"{k}.sharp.png").exists()]; L=pickle.load(open(f,"rb")) if f.exists() and "again" not in sys.argv else {}
    with ProcessPoolExecutor(3) as ex:
        L.update(ex.map(lad,[(k,w) for k in K if k not in L])); pickle.dump(L,open(f,"wb")); R=dict(ex.map(one,[(k,w,L[k]) for k in K]))
    for v in V: m=np.array([R[k][v][1] for k in K]); print("%-12s %s: right first %d of %d, among 16 %d | median lead of the right number %.2f, worst quarter %.2f | wrong: %s"%(v,w,sum(R[k][v][0]==0 for k in K),len(K),sum(R[k][v][0]<16 for k in K),np.median(m),np.percentile(m,25)," ".join(k[:6] for k in K if R[k][v][0])),flush=True)
