"""Judge v0: gradient-boosted trees on the candidates' descriptions, always scored on songs it has not seen."""
import os; os.environ["OMP_NUM_THREADS"]="2"
import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import numpy as np,pickle,os
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip,group,DEV,TEST
from video_tabs import ear,judge
from video_tabs.notes import *
def prep(k):
    f=DATA/f"judge/{k}.pkl"
    if f.exists() and "--new" not in sys.argv: return k,pickle.load(open(f,"rb"))
    y,sr,r,sp=clip(k); p=judge.listen(y,sr,"models/ear-b1.onnx"); C=judge.candidates(p); X=judge.describe(p,C); L=judge.label(C,r); n=ear.transcribe(y,sr,"models/ear-b1.onnx",fuse="auto")
    d=dict(C=C,X=X,L=L,ref=r,span=sp,now=score(r,n,span=sp)["note"]); f.parent.mkdir(exist_ok=True); pickle.dump(d,open(f,"wb")); return k,d
song=lambda k: k[:4] if k[:2]=="gt" else k.split("_")[0]
def fold(a):
    s,D=a; from sklearn.ensemble import HistGradientBoostingClassifier as H
    tr=[k for k in D if song(k)!=s]; te=[k for k in D if song(k)==s]
    ins=lambda k:np.array([D[k]["span"][0]<=t/judge.FPS<=D[k]["span"][1] for t,_ in D[k]["C"]])
    I={k:ins(k) for k in D}; X=np.concatenate([D[k]["X"][I[k]] for k in tr]); L=np.concatenate([D[k]["L"][I[k]] for k in tr]); w=np.concatenate([np.full(I[k].sum(),1/np.sqrt(I[k].sum())) for k in tr])
    M=[H(max_iter=160,learning_rate=.06,max_leaf_nodes=15,min_samples_leaf=25,l2_regularization=3.,max_features=.3,random_state=i).fit(X,L,w) for i in range(3)]
    o=[]
    for k in te:
        d=D[k]; q=np.mean([m.predict_proba(d["X"])[:,1] for m in M],0); r={}
        for bar in (.35,.45,.55):
            n=[dict(t=d["C"][i][0]/judge.FPS,midi=d["C"][i][1]+judge.LOW) for i in judge.select(d["C"],q,bar)]; r[bar]=score(d["ref"],n,span=d["span"])["note"]
        o.append((k,d["now"],r))
    return o
if __name__=="__main__":
    K=DEV+TEST
    with ProcessPoolExecutor(5) as ex: D=dict(ex.map(prep,K))
    print("recall ceiling",{k:round(float(D[k]["L"].sum()/len(D[k]["ref"])),2) for k in D if not k.endswith(("_di","_amp"))}); print("candidates",sum(len(d["C"]) for d in D.values()),"right",int(sum(d["L"].sum() for d in D.values())))
    with ProcessPoolExecutor(5) as ex: R=[x for q in ex.map(fold,[(s,D) for s in dict.fromkeys(map(song,K))]) for x in q]
    G={}
    for k,n,r in R: G.setdefault(group(k),[]).append([n["p"],n["r"],n["f"]]+[r[b][z] for b in r for z in "prf"])
    print("%-12s %-18s %s"%("","now p/r/f","judge at .35 / .45 / .55"))
    for g,v in G.items(): v=np.mean(v,0); print("%-12s %.2f %.2f %.3f   "%(g,*v[:3])+"   ".join("%.2f %.2f %.3f"%tuple(v[i:i+3]) for i in (3,6,9)))
    A=np.array([np.mean(v,0) for v in G.values()]).mean(0); print("mean of groups  %.3f   %.3f %.3f %.3f"%(A[2],A[5],A[8],A[11]))
