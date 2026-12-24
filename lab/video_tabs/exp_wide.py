"""Necks seen at a sharp angle: wires near the camera are thick (their two edges passed for two wires) and the perspective was outside the search. Every neck with known numbers, old readers' and blind ones' (blind_kit.py), and the pictures that are no neck.
python exp_wide.py prepare | python exp_wide.py NAME[=VALUE]...      settings of video_tabs.count to try, e.g. WIDE=0 STEEP=0"""
import os,sys,json,pickle,time,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import count; from video_tabs.notes import DATA
F=DATA/"judge/wide_necks.pkl"
def prepare():
    O=[]; T=json.loads((DATA/"necks/truth.json").read_text())
    for k,t in T.items():
        if (DATA/f"necks/{k}.sharp.png").exists() and (t.get("frets") or t.get("neck") is False): O.append((k,"old",cv2.imread(str(DATA/f"necks/{k}.sharp.png")),json.loads((DATA/f"necks/{k}.json").read_text())["wires"],t.get("frets") or None))
    A={}
    for f in sorted((DATA/"judge").glob("blind_*_readers.json")):
        for r in json.loads(f.read_text()):
            for s in r["sheets"]: A.setdefault(s["sheet"],[]).append(s)
    for k,q in A.items():
        v=[{a["letter"]:a["fret"] for a in s["anchors"]} for s in q]; both=[x for x in v[0] if len(v)==2 and x in v[1]]; good=len(both)>=2 and all(v[0][x]==v[1][x] for x in both) and all(s["confidence"] in("certain","likely") for s in q); none=not any(s["is_neck"] for s in q)
        if not(good or none): continue
        r,c=k.rsplit("_",1); d=pickle.load(open(DATA/f"seen3/{r}.pkl","rb"))[1][int(c)][1]; O.append((k,"blind",d["sharp"],json.loads((DATA/f"blind/{k}.json").read_text())["wires"],{**v[1],**v[0]} if good else None))
    pickle.dump(O,open(F,"wb")); print(len(O),"pictures;",{(w,t is not None):sum(a[1]==w and (a[4] is not None)==(t is not None) for a in O) for _,w,_,_,t in O})
def off(p,w,fr): n=np.arange(-14,40); x=count.law(p,n); g=~np.isnan(x); o=np.argsort(x[g]); e=np.array([np.interp(w[a],x[g][o],n[g][o])-f for a,f in fr.items() if a in w]); return float(np.median(e)),float(np.abs(e-np.median(e)).max())
def one(a):
    (k,where,pic,w,fr),S=a; cv2.setNumThreads(1); t=time.time()
    for n,v in S.items(): setattr(count,n,v)
    G=count.ladder(pic)[0]; top=round(float(G[0][0]),2) if G else 0.; z=time.time()-t
    if fr is None: return k,where,None,top,z,0.
    E=[off(q,w,fr) for _,q,_ in G]; L=[i for i,(x,y) in enumerate(E) if y<.8 and abs(x-round(x))<.35]; return k,where,L[0] if L else 99,top,z,round(float(G[L[0]][0]),2) if L else 0.
if __name__=="__main__":
    if sys.argv[1:]==["prepare"]: prepare(); sys.exit()
    S={a.split("=")[0]:float(a.split("=")[1]) for a in sys.argv[1:]}; O=pickle.load(open(F,"rb"))
    with ProcessPoolExecutor(3) as ex: R=list(ex.map(one,[(o,S) for o in O]))
    for w in ("old","blind"):
        r=[q for q in R if q[1]==w and q[2] is not None]; f=[q for q in R if q[1]==w and q[2] is None]; print("%s %-6s %2d necks: right ladder first %d, among six %d; first and above the bar (.72) %d | %d no necks, above the bar %d, strongest %s | %.1f s each"%(S,w,len(r),sum(q[2]==0 for q in r),sum(q[2]<99 for q in r),sum(q[2]==0 and q[3]>=.72 for q in r),len(f),sum(q[3]>=.72 for q in f),sorted([q[3] for q in f])[-3:],np.mean([q[4] for q in R if q[1]==w])))
        print("    not first or below:",[(q[0],q[2],q[3],q[5]) for q in r if q[2]!=0 or q[3]<.72])
