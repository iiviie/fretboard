"""All listeners, any mix.   python combo.py evidence TAB.pt TAG dev|rest|exam     then   python combo.py score TAG [--rest] [--exam]
Evidence: the retrained small ear (d1) and our own model (TabNet) beside what ladder.py cached for the others (suffix GF = both big ears)."""
import os; os.environ["OMP_NUM_THREADS"]="1"
from ladder import *
D1="models/ear-d1.onnx"; F_=lambda k,tag:DATA/f"judge/all{tag}_{k}.pkl"
def small(k):
    f=DATA/f"judge/d1_{k}.pkl"
    if not f.exists(): y,sr,r,sp=clip(k); pickle.dump({q:v.astype("float16") for q,v in ear.posteriors(y,sr,D1).items() if q in("onset","soft","note")},open(f,"wb"))
    return k
def evidence_all(K,ck,tag):
    import torch; from video_tabs import tabnet
    with ProcessPoolExecutor(3) as ex: list(ex.map(small,K))
    d="mps" if torch.backends.mps.is_available() else "cpu"; nets=[tabnet.load(c,d) for c in ck.split(",")]; q=slice(judge.LOW-21,judge.LOW-21+judge.NOTES)
    for k in K:
        y,sr,r,sp=clip(k); p=[tabnet.posteriors(n,y,sr) for n in nets]; p={q:np.mean([x[q] for x in p],0) for q in ("onset","note")}; a=pickle.load(open(DATA/f"judge/threeGF_{k}.pkl","rb")); s=pickle.load(open(DATA/f"judge/d1_{k}.pkl","rb")); T=len(a["p"]["note"]); fit=lambda z:np.pad(np.asarray(z,"float32"),((0,max(0,T-len(z))),(0,0)))[:T]
        o=dict(a["p"]); o.update(d_on=fit(np.maximum(s["onset"],s["soft"])).astype("float16"),d_n=fit(s["note"]).astype("float16"),t_on=fit(p["onset"][:,q]).astype("float16"),t_n=fit(p["note"][:,q]).astype("float16")); pickle.dump(dict(p=o,ref=a["ref"],span=a["span"]),open(F_(k,tag),"wb"))
def picks_all(p,c,gap=.06):
    """c: weights of b1, d1, basic-pitch, big ears, TabNet; bar; bar relative to the clip; how much more a sounding pitch must show"""
    a,d,b,g,t,bar,rel,held=c; O=gaussian_filter1d(a*np.maximum(p["onset"],p["soft"])+d*p["d_on"]+b*p["bo"]+g*np.minimum(1,1.6*p["go"])+t*np.minimum(1,1.3*p["t_on"]),.6,axis=0); N=a*p["note"]+d*p["d_n"]+b*p["bn"]+g*p["gn"]+t*p["t_n"]; M=maximum_filter1d(O,2*int(gap*judge.FPS)+1,axis=0); T,P=np.nonzero((O>=.12)&(O>=M)); s=O[T,P]; q=s[s>.25]
    if rel and len(q): bar=min(bar,rel*np.percentile(q,75))
    return [dict(t=i/judge.FPS,midi=m+judge.LOW,conf=float(x)) for i,m,x in zip(T,P,s) if x>=bar and N[i:i+6,m].max(initial=0)>=.2 and not (held and x<bar+held and N[max(0,i-6):i,m].min(initial=1)>.5)]
def run_all(a):
    k,tag,C=a; d=pickle.load(open(F_(k,tag),"rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; return k,[score(d["ref"],picks_all(p,c),span=d["span"])["note"] for c in C]
if __name__=="__main__":
    if sys.argv[1]=="evidence": evidence_all(dict(dev=D_,rest=R_,exam=X_)[sys.argv[4]],sys.argv[2],sys.argv[3])
    else:
        W=dict(now=(.25,0,.25,.5,0),new_small=(0,.25,.25,.5,0),both_small=(.15,.15,.2,.5,0),tab_alone=(0,0,0,0,1),big_tab=(0,0,0,.5,.5),all_a=(.12,.13,.15,.3,.3),all_b=(0,.2,.15,.35,.3),all_c=(0,.15,.1,.4,.35),all_d=(.1,.1,.2,.4,.2),no_basic=(0,.25,0,.4,.35)); C=[(*w,bar,rel,h) for w in W.values() for bar in (.4,.5,.6) for rel in (0,.6,.7) for h in (0,.15)]; S=D_+(R_ if "--rest" in sys.argv else [])+(X_ if "--exam" in sys.argv else [])
        with ProcessPoolExecutor(4) as ex: R=dict(ex.map(run_all,[(k,sys.argv[2],C) for k in S]))
        for n,w in W.items():
            j=max((j for j in range(len(C)) if C[j][:5]==w),key=lambda j:mean(R,j,D_)); print("%-10s %-14s dev "%(n,C[j][5:]),line(R,j,D_)); "--rest" in sys.argv and print(" "*25,"rest",line(R,j,R_)); "--exam" in sys.argv and print(" "*25,"exam",line(R,j,X_))
