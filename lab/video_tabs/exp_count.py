"""The dot reader on every sharp neck; against the truth if it is there.   python exp_count.py [KEY...]"""
import os,sys,json,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import count,frets; from video_tabs.notes import DATA
N=DATA/"necks"
def off(p,key,truth):
    w=json.loads((N/f"{key}.json").read_text())["wires"]; n=np.arange(-3,30); x=count.law(p,n); g=~np.isnan(x); o=np.argsort(x[g]); e=np.array([np.interp(w[a],x[g][o],n[g][o])-f for a,f in truth.items() if a in w]); return float(np.median(e)),float(np.abs(e-np.median(e)).max())
def one(k):
    cv2.setNumThreads(1); f=N/f"{k}.sharp.png"
    try: return k,count.read(cv2.imread(str(f)))
    except Exception as e: return k,repr(e)
if __name__=="__main__":
    K=sys.argv[1:] or sorted(f.name[:-10] for f in N.glob("*.sharp.png")); T=json.loads((N/"truth.json").read_text()) if (N/"truth.json").exists() else {}
    with ProcessPoolExecutor(4) as ex: R=dict(ex.map(one,K))
    pickle.dump(R,open(DATA/"judge/count.pkl","wb")); good=n=0
    for k,r in R.items():
        if isinstance(r,str) or not r: print("%-16s nothing found %s | truth %s"%(k,r,T.get(k,{}).get("note",""))); continue
        t=T.get(k,{}).get("frets"); s=""
        if t: E=[off(q,k,t) for _,q,_ in r]; ok=[i for i,(a,b) in enumerate(E) if abs(a)<.5 and b<.8]; good+=0 in ok; n+=1; s="%s off %+.1f (uneven %.1f), right at place %s"%("ok   " if 0 in ok else "WRONG",*E[0],ok[0]+1 if ok else "-")
        z,q,i=r[0]; print("%-16s %.2f (next %.2f) ladder %.2f marks %.2f 12th at %4.0f %s | %s"%(k,z,r[1][0] if len(r)>1 else 0,i["ladder"],i["marks"],count.law(q,12),s or T.get(k,{}).get("note",""),[(c[0],"pair" if c[2]>c[1] else "dot") for c in i["cells"] if max(c[1:])>.55]))
    if n: print("right:",good,"of",n)
