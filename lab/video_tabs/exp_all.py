"""Number the necks from everything known, against the truth.   python exp_all.py [-f] : -f makes the features anew; VOTES="r1_f0 r1_f1" lets our own eye speak (board_votes.py), SHARP=necks2 takes other straightened pictures (exp_laid.py), OUT=name writes elsewhere"""
import os,sys,json,pickle,warnings,itertools; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import number; from video_tabs.notes import DATA
from exp_number import study; from exp_count import off
N=DATA/"necks"; P=DATA/f"judge/{os.environ.get('OUT','number_f')}.pkl"; B={}
for t in os.environ.get("VOTES","").split(): B.update(pickle.load(open(DATA/f"judge/board_votes_{t}.pkl","rb")))
def one(k):
    cv2.setNumThreads(1)
    try: d,ns=study(k,"old"); d["eye"]=B.get(k) or d.get("eye"); return k,number.features(d,ns,cv2.imread(str(DATA/os.environ.get("SHARP","necks")/f"{k}.sharp.png")))
    except Exception as e: return k,repr(e)
def judge(T,F,w,show=False):
    good=0
    for k,f in F.items():
        t=T.get(k,{}).get("frets")
        if isinstance(f,str) or not f:
            if show: print("%-16s no ladder %s"%(k,f if f else "")); 
            continue
        q=sorted(f,key=lambda x:number.total(x,w)); g=q[0]; m=number.total(q[1],w)-number.total(g,w) if len(q)>1 else 9; E=[off(x["law"],k,t) for x in q] if t else None; ok=[i for i,(a,b) in enumerate(E) if abs(a)<.7 and b<.9] if t else []; good+=0 in ok
        if show: print("%-16s %-6s %s margin %.2f place %s | ladder %.2f marks %.2f ends %.1f any %.1f cost %.2f known %.2f wood %.2f run %s"%(k,"-" if not t else "ok" if 0 in ok else "WRONG","off %+5.1f"%E[0][0] if t else "         ",m,ok[0]+1 if ok else "-",g["ladder"],g["marks"],g["ends"],g["any"],g["cost"],g["known"],g["wood"],g["run"]))
    return good
if __name__=="__main__":
    T=json.loads((N/"truth.json").read_text()); F=pickle.load(open(P,"rb")) if P.exists() and "-f" not in sys.argv else {}; K=[k for k in T if k not in F and (N/f"{k}.sharp.png").exists()]
    if K:
        with ProcessPoolExecutor(2) as ex: F.update(ex.map(one,K,chunksize=1))
        pickle.dump(F,open(P,"wb"))
    print("right:",judge(T,F,number.W,True),"of",sum(bool(T[k]["frets"]) for k in F if k in T))
    for w in (dict(marks=0),dict(ends=0),dict(cost=0,known=0),dict(wood=0),dict(any=0),dict(any=1.2),dict(any=4),dict(any=6),dict(marks=.5),dict(marks=2.)): print(w,judge(T,F,{**number.W,**w}))
