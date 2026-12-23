"""Where do chord notes get lost? Recall by how many strings start together, and what the listeners had for the missed ones.   python exp_chords.py TAG"""
import os,sys; os.environ["OMP_NUM_THREADS"]="1"; import warnings; warnings.simplefilter("ignore")
from combo import *; from video_tabs import hear
TAG=sys.argv[1]
def f(k):
    y,sr,r,sp=clip(k); d=pickle.load(open(F_(k,TAG),"rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; c,N=hear.weigh(p); z,K,i=hear.settle(c,N,hear.MIX5); H=[c[j] for j in K]
    R=[n for n in r if sp[0]<=n["t"]<=sp[1]]; hit={a for a,b in match(R,H,.05)}; w=dict(hear.MIX5)["w"]; T=np.array([n["t"] for n in R]); M=np.array([n["midi"] for n in R]); o=[]
    O=gaussian_filter1d(w[0]*np.maximum(p["onset"],p["soft"])+w[1]*p["d_on"]+w[2]*p["bo"]+w[3]*np.minimum(1,1.6*p["go"])+w[4]*np.minimum(1,1.3*p["t_on"]),.6,axis=0)
    for a,n in enumerate(R):
        g=np.flatnonzero(np.abs(T-n["t"])<.05); t=int(n["t"]*judge.FPS); m=n["midi"]-judge.LOW; e=float(O[max(0,t-4):t+5,m].max(initial=0)) if 0<=m<O.shape[1] else 0; low=M[g].min()
        o.append((grp(k),len(g),a in hit,e,int(n["midi"]-low),any(M[q]!=n["midi"] and (n["midi"]-M[q]) in (12,24,19,28,31) for q in g),n["off"]-n["t"],float(p["note"][t:t+6,m].max(initial=0)) if 0<=m<O.shape[1] else 0))
    return o
if __name__=="__main__":
    with ProcessPoolExecutor(4) as ex: A=[x for o in ex.map(f,D_+R_+X_) for x in o]
    for nm,G in (("not exam",lambda g:g[:4]!="exam"),("exam",lambda g:g[:4]=="exam")):
        print(nm); B=[x for x in A if G(x[0])]
        for n in range(1,7):
            C=[x for x in B if min(x[1],6)==n]; M=[x for x in C if not x[2]]
            if len(C)>9: print("  %d together: %4d notes, missed %.2f | of the missed: evidence >.4 %.2f, .25-.4 %.2f, .1-.25 %.2f, <.1 %.2f | an octave/fifth above another note: missed %.2f, others %.2f"%(n,len(C),len(M)/len(C),*[np.mean([a<=x[3]<b for x in M]) if M else 0 for a,b in ((.4,9),(.25,.4),(.1,.25),(-1,.1))],*[np.mean([not x[2] for x in C if x[5]==v]) if any(x[5]==v for x in C) else -1 for v in (True,False)]))
