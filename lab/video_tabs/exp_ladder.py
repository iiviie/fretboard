"""Is the best ladder of wires the right one? Straightened pictures against the true numbers of their wires.   python exp_ladder.py necks|necks2 DENSE..."""
import os,sys,json,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import count; from video_tabs.notes import DATA; from exp_count import off
T=json.loads((DATA/"necks/truth.json").read_text())
def one(a):
    k,where,dense=a; cv2.setNumThreads(1); count.DENSE=dense; p=cv2.imread(str(DATA/where/f"{k}.sharp.png")); C=count.read(p); G,_,_=count.ladder(p); t=T[k].get("frets")
    if not t: return k,None,round(float(G[0][0]),2) if G else 0.,None
    E=[off(q,k,t) for _,q,_ in G]; L=[i for i,(x,y) in enumerate(E) if y<.8 and abs(x-round(x))<.35]; R=[i for i,c in enumerate(C) if (lambda x,y:abs(x)<.7 and y<.9)(*off(c[2],k,t))]; return k,L[0] if L else 99,round(float(G[0][0]),2) if G else 0.,R[0] if R else 99
if __name__=="__main__":
    w=sys.argv[1]; K=[k for k in T if (DATA/w/f"{k}.sharp.png").exists() and ("ONLY" not in os.environ or (DATA/os.environ["ONLY"]/f"{k}.sharp.png").exists())]
    with ProcessPoolExecutor(3) as ex:
        for d in map(float,sys.argv[2:]):
            R=list(ex.map(one,[(k,w,d) for k in K])); r=[q for q in R if q[1] is not None]; f=[q for q in R if q[1] is None]
            print("%s DENSE %.0f: %d necks, right ladder first %d, among the first six %d | right number first by dots and ends %d, among 16 %d | weakest true necks %s | strongest that are none %s | first ladder wrong: %s"%(w,d,len(r),sum(q[1]==0 for q in r),sum(q[1]<99 for q in r),sum(q[3]==0 for q in r),sum(q[3]<16 for q in r),sorted(q[2] for q in r)[:4],sorted([q[2] for q in f])[-4:],[q[0][:6] for q in r if q[1]]),flush=True)
