"""Hand a draft to a language model and take back only what the rules allow.
python finish.py sheet SUFFIX OUTDIR clip...            blind bar sheets A.txt, B.txt ... and key.json
python finish.py score SUFFIX OUTDIR answers.json       fixed / spoiled per model"""
import sys,json,pickle,warnings; warnings.simplefilter("ignore"); import numpy as np
from pathlib import Path
from video_tabs import judge,riff; from video_tabs.notes import *; from exp_three import fuse; import bars
W=(.4,.2,.4)
def evidence(k,suf):
    d=pickle.load(open(DATA/f"judge/three{suf}_{k}.pkl","rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; c=[n for n in fuse(p,W,.2,.15) if d["span"][0]<=n["t"]<=d["span"][1]]; N=np.maximum(p["note"],p["gn"]); z,_,info=riff.settle([n["t"] for n in c],[n["midi"] for n in c],[n["conf"] for n in c],k=.5,half=16,need=.6,mid=.5)
    C=[(int(round(n["t"]*judge.FPS)),n["midi"]-judge.LOW) for n in c]; K=set(judge.select(C,z,.5,.06))
    for i,(n,(t,m)) in enumerate(zip(c,C)): n.update(id=i,raw=n["conf"],conf=float(z[i]),draft=i in K,rang=int(99*N[max(0,t-6):max(1,t-1),m].min()))
    return c,d,C,info
if __name__=="__main__":
    how,suf,out=sys.argv[1],sys.argv[2],Path(sys.argv[3]); out.mkdir(parents=True,exist_ok=True)
    if how=="sheet":
        key={}
        for a,k in zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ",sys.argv[4:]):
            c,d,C,i=evidence(k,suf); (out/f"{a}.txt").write_text(bars.text(c)); key[a]=k; print(a,k,len(c),"candidates, draft",sum(n["draft"] for n in c),"repeat %.2f"%i["repeat"],len((out/f"{a}.txt").read_text()),"chars")
        (out.parent/f"{out.name}_key.json").write_text(json.dumps(key))
    else:
        key=json.loads((out.parent/f"{out.name}_key.json").read_text()); A=json.loads(Path(sys.argv[4]).read_text()); E={a:evidence(k,suf) for a,k in key.items()}
        for who,ans in A.items():
            T=np.zeros(4,int); F=[]; line=[]
            for q in ans:
                c,d,C,_=E[q["clip"]]; ok=set(np.flatnonzero(judge.label(C,d["ref"]))); D={n["id"] for n in c if n["draft"]}; dr=set(q["drop"])&D; ad={i for i in q["add"] if 0<=i<len(c)}-D; f=lambda K:score(d["ref"],[dict(t=c[i]["t"],midi=c[i]["midi"]) for i in K],span=d["span"])["note"]["f"]; F.append((f(D),f((D-dr)|ad))); T+=[len(dr-ok),len(dr&ok),len(ad&ok),len(ad-ok)]; line.append("%s %.3f>%.3f"%(key[q["clip"]],*F[-1]))
            print("%-8s %.3f > %.3f   removed right/wrong %d/%d, added right/wrong %d/%d   "%(who,*np.mean(F,0),*T)," ".join(line))
