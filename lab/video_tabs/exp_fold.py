"""A small, readable judge on the bar grid: a dozen numbers per candidate, one straight line through them, tested on songs it never saw.
python exp_fold.py [KEYSUFFIX]"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,pickle,numpy as np
from concurrent.futures import ProcessPoolExecutor
from evaluate import group,DEV,TEST; from video_tabs import judge; from video_tabs.notes import *; from exp_three import KS,fuse; from bars import pulse
from scipy.optimize import minimize
FPS=judge.FPS; lo=lambda x:np.log((np.asarray(x)+.03)/(1.03-np.asarray(x))); W=(.4,.2,.4)
NAMES="own ear bp big ring grid echo echo*like neigh_over semi double level onlybp short bias".split()
def feats(k,suf=""):
    d=pickle.load(open(DATA/f"judge/three{suf}_{k}.pkl","rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; c=[n for n in fuse(p,W,.13,.15) if d["span"][0]-.3<=n["t"]<=d["span"][1]+.3]; C=[(int(round(n["t"]*FPS)),n["midi"]-judge.LOW) for n in c]
    t=np.array([n["t"] for n in c]); s=np.array([n["conf"] for n in c]); m=np.array([n["midi"] for n in c]); w=np.clip(s-.3,0,1)+1e-6; st,ph,q=pulse(t,w); x=(t-ph)/st; n=np.rint(x).astype(int); n0=n.min(); n-=n0; N=n.max()+1
    M=np.zeros((N,128)); 
    for i in range(len(c)): M[n[i],m[i]]=max(M[n[i],m[i]],s[i])
    H=10; P=np.pad(M,((H,H),(0,0))); V=np.stack([P[i:i+2*H+1] for i in range(N)]); wt=np.exp(-np.abs(np.arange(-H,H+1))/6.)[None,:,None]; V=(V*np.sqrt(wt)).reshape(N,-1); nn=np.linalg.norm(V,axis=1)+1e-6; G=(V/nn[:,None])@(V/nn[:,None]).T
    N_=np.maximum(p["note"],p["gn"]); A=np.maximum(p["onset"],p["soft"]); X=[]; lvl=np.median(s[s>.45]) if (s>.45).any() else .5
    for i,(f,q_) in enumerate(C):
        a=slice(max(0,f-3),f+4); g=G[n[i]].copy(); g[max(0,n[i]-3):n[i]+4]=-1
        # the cell itself must not vote for its own likeness
        J=[]; 
        for _ in range(6):
            j=int(g.argmax())
            if g[j]<.35: break
            J.append(j); g[max(0,j-1):j+2]=-1
        z=np.array([G[n[i],j] for j in J])**3 if J else np.zeros(0); e=np.array([max(M[j,m[i]],.8*M[max(0,j-1):j+2,m[i]].max()) for j in J]) if J else np.zeros(0); like=G[n[i],J[0]] if J else 0; ec=float((z*lo(e)).sum()/(z.sum())) if J else -1.2
        near=np.abs(t-t[i])<.04; sj=s*near; ov=max([sj[near&(m==m[i]-o)].max(initial=0) for o in (12,19,24,28)]); se=max(s[(np.abs(t-t[i])<.09)&(np.abs(m-m[i])==1)].max(initial=0)-s[i],0); db=max(s[(np.abs(t-t[i])<.85*st)&(m==m[i])&(np.arange(len(m))!=i)].max(initial=0)-s[i],0)
        r=N_[max(0,f-6):max(1,f-1),q_].min(); eb,bb,gb=A[a,q_].max(),p["bo"][a,q_].max(),min(1,1.6*p["go"][a,q_].max()); L=(N_[f:f+12,q_]>.3).mean()
        X.append([lo(s[i]),lo(eb),lo(bb),lo(gb),r,min(1,2*abs(x[i]-round(x[i]))),ec,(ec+1.2)*max(0,like-.45)*2,max(0,ov-s[i]),se,db,s[i]-lvl,max(0,bb-max(eb,gb)),1-L,1.])
    return np.array(X),judge.label(C,d["ref"]),C,t,m,d["ref"],d["span"]
def fit(X,y,w,l2=.02):
    mu,sd=X.mean(0),X.std(0)+1e-6; mu[-1],sd[-1]=0,1; Z=(X-mu)/sd
    def f(b): z=Z@b; return (w*(np.logaddexp(0,z)-y*z)).sum()/w.sum()+l2*(b[:-1]**2).sum()/2,Z.T@(w*(1/(1+np.exp(-z))-y))/w.sum()+l2*np.r_[b[:-1],0]
    return minimize(f,np.zeros(X.shape[1]),jac=True,method="L-BFGS-B").x,mu,sd
song=lambda k:k[:4] if k[:2]=="gt" else k.split("_")[0]
def pick(D,k,q,bar): X,y,C,t,m,r,sp=D[k]; K=judge.select(C,q,bar,.06); return score(r,[dict(t=t[i],midi=int(m[i])) for i in K],span=sp)["note"]
if __name__=="__main__":
    suf=sys.argv[1] if len(sys.argv)>1 else ""
    with ProcessPoolExecutor(5) as ex: D=dict(zip(KS,ex.map(feats,KS,[suf]*len(KS))))
    G=list(dict.fromkeys(map(group,KS))); R={}
    for S in dict.fromkeys(map(song,KS)):
        T=[k for k in KS if song(k)!=S]; X=np.concatenate([D[k][0] for k in T]); y=np.concatenate([D[k][1] for k in T]); w=np.concatenate([np.full(len(D[k][1]),1/len(D[k][1])/sum(group(j)==group(k) for j in T)) for k in T])
        for nm,cols in dict(own=[0,14],listeners=[0,1,2,3,4,14],plus_grid=[0,1,2,3,4,5,8,9,10,11,12,13,14],everything=list(range(15))).items():
            b,mu,sd=fit(X[:,cols],y,w)
            for k in KS:
                if song(k)==S:
                    q=1/(1+np.exp(-((D[k][0][:,cols]-mu)/sd)@b))
                    for bar in (.35,.4,.45,.5): R[nm,bar,k]=pick(D,k,q,bar)
    for nm in ("own","listeners","plus_grid","everything"):
        for bar in (.35,.4,.45,.5): print("%-11s %.2f mean %.3f |"%(nm,bar,np.mean([np.mean([R[nm,bar,k]["f"] for k in KS if group(k)==g]) for g in G]))," ".join("%s %.2f/%.2f=%.3f"%(g,*[np.mean([R[nm,bar,k][z] for k in KS if group(k)==g]) for z in "prf"]) for g in G))
    b,mu,sd=fit(np.concatenate([D[k][0] for k in KS]),np.concatenate([D[k][1] for k in KS]),np.concatenate([np.full(len(D[k][1]),1/len(D[k][1])) for k in KS])); print(" ".join(f"{n} {v:+.2f}" for n,v in zip(NAMES,b)))
