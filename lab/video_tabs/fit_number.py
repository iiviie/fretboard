"""Learn how much each cue should count from the necks with known numbers, always tested on necks left out.   python fit_number.py
A softmax over the ways to number one neck: the right one should win."""
import json,pickle,numpy as np; from scipy.optimize import minimize
from video_tabs import number; from video_tabs.notes import DATA; from exp_count import off
N=("marks","any","ladder","ends","cost","known","wood"); T=json.loads((DATA/"necks/truth.json").read_text()); F=pickle.load(open(DATA/"judge/number_f.pkl","rb")); X,Y,K=[],[],[]
for k,f in F.items():
    if isinstance(f,str) or not f or not T.get(k,{}).get("frets") or max(q["ladder"] for q in f)<number.NECK: continue
    ok=np.array([(lambda a,b:abs(a)<.7 and b<.9)(*off(q["law"],k,T[k]["frets"])) for q in f]); X.append(np.array([[float(q[n]) for n in N] for q in f])*np.array([1,1,1,1,-1,1,-1])); Y.append(ok); K.append(k)
print(len(K),"necks; the right numbering is among the candidates on",sum(y.any() for y in Y)); w0=np.array([number.W[n] for n in N])
def loss(w,I,l2=.15):
    e=l2*(((w-w0*2.5)/(w0*2.5))**2).sum()
    for i in I:
        if not Y[i].any(): continue
        z=X[i]@w; m=z.max(); e+=np.log(np.exp(z-m).sum())-np.log(np.exp(z[Y[i]]-m).sum())
    return e
def test(w,i): z=X[i]@w; j=int(z.argmax()); o=np.sort(z)[::-1]; p=np.exp(z-z.max()); p/=p.sum(); return bool(Y[i][j]),float(p[j])
I=np.arange(len(K)); fold=[I[i::8] for i in range(8)]; R={}
for f in fold:
    w=minimize(loss,w0*2.5,args=([i for i in I if i not in f],),bounds=[(0,None)]*len(N),method="L-BFGS-B").x
    for i in f: R[i]=test(w,i)
H={i:test(w0*2.5,i) for i in I}; w=minimize(loss,w0*2.5,args=(I,),bounds=[(0,None)]*len(N),method="L-BFGS-B").x
for n,Q in (("by hand",H),("learned, left out",R)):
    print("%-18s right %d of %d |"%(n,sum(o for o,_ in Q.values()),len(Q))," ".join("sure>%.2f: %d of %d right"%(c,sum(o for o,p in Q.values() if p>c),sum(p>c for _,p in Q.values())) for c in (.8,.9,.95)))
print("weights",dict(zip(N,np.round(w/2.5,2)))); print("wrong, left out:",[(K[i],round(R[i][1],2)) for i in I if not R[i][0]])
