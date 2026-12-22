"""Hand a draft to a language model and take back only what the rules allow.
python finish.py sheet SUFFIX OUTDIR clip...            blind bar sheets A.txt, B.txt ... and key.json
python finish.py score SUFFIX OUTDIR answers.json       fixed / spoiled per model"""
import sys,json,pickle,warnings; warnings.simplefilter("ignore"); import numpy as np
from pathlib import Path
from video_tabs import judge,hear; from video_tabs.notes import *; import bars
def evidence(k,suf):
    """the pipeline's own draft (hear.py) and everything it considered"""
    d=pickle.load(open(DATA/f"judge/three{suf}_{k}.pkl","rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; c,N=hear.weigh(p); c=[n for n in c if d["span"][0]<=n["t"]<=d["span"][1]]; z,K,info=hear.settle(c,N); K=set(K); keep=[i for i in range(len(c)) if z[i]>.12 or i in K]; R=np.maximum(p["note"],p["gn"]); o=[]
    for j,i in enumerate(keep): n=c[i]; o.append(dict(n,id=j,raw=n["conf"],conf=float(z[i]),draft=i in K,rang=int(99*R[max(0,n["f"]-6):max(1,n["f"]-1),n["midi"]-judge.LOW].min())))
    return o,d,[(n["f"],n["midi"]-judge.LOW) for n in o],info
if __name__=="__main__":
    how,suf,out=sys.argv[1],sys.argv[2],Path(sys.argv[3]); out.mkdir(parents=True,exist_ok=True)
    if how=="sheet":
        key={}
        for a,k in zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ",sys.argv[4:]):
            c,d,C,i=evidence(k,suf); (out/f"{a}.txt").write_text(bars.text(c)); key[a]=k; print(a,k,len(c),"candidates, draft",sum(n["draft"] for n in c),len((out/f"{a}.txt").read_text()),"chars")
        (out.parent/f"{out.name}_key.json").write_text(json.dumps(key))
    else:
        key=json.loads((out.parent/f"{out.name}_key.json").read_text()); A=json.loads(Path(sys.argv[4]).read_text()); E={a:evidence(k,suf) for a,k in key.items()}
        for who,ans in A.items():
            T=np.zeros(4,int); F=[]; line=[]
            for q in ans:
                c,d,C,_=E[q["clip"]]; ok=set(np.flatnonzero(judge.label(C,d["ref"]))); D={n["id"] for n in c if n["draft"]}; dr=set(q["drop"])&D; ad={i for i in q["add"] if 0<=i<len(c)}-D; f=lambda K:score(d["ref"],[dict(t=c[i]["t"],midi=c[i]["midi"]) for i in K],span=d["span"])["note"]["f"]; F.append((f(D),f((D-dr)|ad))); T+=[len(dr-ok),len(dr&ok),len(ad&ok),len(ad-ok)]; line.append("%s %.3f>%.3f"%(key[q["clip"]],*F[-1]))
            print("%-8s %.3f > %.3f   removed right/wrong %d/%d, added right/wrong %d/%d   "%(who,*np.mean(F,0),*T)," ".join(line))
