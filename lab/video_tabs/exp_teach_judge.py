"""Does the camera's teaching help?   python exp_teach_judge.py folds | clips   [side files...]
folds: (a) held-out reels against the camera's certain labels, with simpler ways to use the same labels beside it
clips: (b) the held-out player's true strings, (c) the four filmed clips against Astra's strings, (d) finished tabs without any picture; before and after"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,json,pickle; import numpy as np,torch; torch.set_num_threads(1)
import exp_teach as T; T.D="cpu"
from exp_teach import *; from scipy.optimize import minimize
from video_tabs import finger,hear
REG=np.array([0]*52+[1]*8+[2]*8+[3]*60)                                                          # pitch regions: to D#3, to B3, to G4, above
lab=lambda ns:[i for i,n in enumerate(ns) if certain(n) and choices(n)>=2]
def table(rows,cols,head):
    print("%-44s"%head+" ".join("%11s"%c for c in cols)); [print("%-44s"%n+" ".join("%11s"%x for x in v)) for n,v in rows]
def fit_bias(V,q,m,l2=.02):
    """one correction per string and pitch region"""
    r=REG[m]
    def f(b): z=V+b.reshape(4,6)[r]; z=z-z.max(1,keepdims=True); lz=z-np.log(np.exp(z).sum(1,keepdims=True)); return float(-(q*lz).sum(1).mean()+l2*(b**2).sum()/4)
    return minimize(f,np.zeros(24),method="L-BFGS-B").x.reshape(4,6)
def voice(S): return np.where(S>1e-9,np.log(S+.02),-9.)
def fit_prior(q,m):
    """what the pitch alone says: how often each string took it (and its neighbours in pitch) in the taught reels"""
    C=np.zeros((128,6)); np.add.at(C,m,q); k=np.exp(-.5*(np.arange(-6,7)/2.)**2); return np.stack([np.convolve(C[:,s],k,"same") for s in range(6)],1)+.3
def habit(pr,m): x=pr[m]; return np.where(np.array([[0<=a-o<=tn.FRETS for o in OPEN] for a in m]),np.log(x/x.sum(1,keepdims=True)),-9.)
def fit_mix(D_,l2=.02):
    """how much to believe the sound, how much the habit of players (always counted on other reels), and a bias; D_: per reel (voice, q, midi) of its certain notes. returns a function of voice and midi"""
    D_=[d for d in D_ if len(d[1])]; H=[habit(fit_prior(np.concatenate([d[1] for j,d in enumerate(D_) if j!=i]),np.concatenate([d[2] for j,d in enumerate(D_) if j!=i])),D_[i][2]) for i in range(len(D_))]; V=np.concatenate([d[0] for d in D_]); q=np.concatenate([d[1] for d in D_]); r=REG[np.concatenate([d[2] for d in D_])]; H=np.concatenate(H); w=np.concatenate([np.full(len(d[1]),len(d[1])**-.5) for d in D_]); w/=w.sum(); no=V<=-9
    def f(p): z=np.where(no,-99,p[0]*V+p[1]*H+p[2:].reshape(4,6)[r]); z=z-z.max(1,keepdims=True); lz=z-np.log(np.exp(z).sum(1,keepdims=True)); return float(-((q*np.maximum(lz,-99)).sum(1)*w).sum()+l2*(p[2:]**2).sum()/4)
    p=minimize(f,np.r_[.5,.5,np.zeros(24)],method="L-BFGS-B",bounds=[(0,None)]*2+[(None,None)]*24).x; pr=fit_prior(np.concatenate([d[1] for d in D_]),np.concatenate([d[2] for d in D_])); g=lambda x,m:np.where(x>-9,p[0]*x+p[1]*habit(pr,m)+p[2:].reshape(4,6)[REG[m]],-99.); g.w=p[:2]; g.pr=pr; g.b=p[2:].reshape(4,6); return g
def level(z): z=z-z.max(1,keepdims=True); return np.maximum(z-np.log(np.exp(z).sum(1,keepdims=True)),-6.)
def tuned(add,name,k,V,Y,J):
    """tuned by the camera on one half of the reel, asked on the other"""
    h=np.zeros(len(V),int); mid=J[len(J)//2]
    for a,z in ((range(mid),range(mid,len(V))),(range(mid,len(V)),range(mid))):
        c=[dict(voice=v.copy()) for v in V]; hear.calibrate(c,[dict(string=int(y)) for y in Y],[i in a and i in J for i in range(len(V))]); h[list(z)]=np.array([c[i]["voice"].argmax() for i in z],int)
    add(name,k,h)
def pick(X): return X.argmax(1)
if __name__=="__main__":
    L=reels(); net=tn.load(str(DATA/"models/live/tab.pt")); plain=teach.Side(net,3).eval()
    if sys.argv[1]=="folds":
        K=[k for k in L if k not in NEVER and feats(k)]; FO=groups(K); V={}; Y={}; M={}; Qs={}; clean={k:feats(k)[0] for k in K}; J={k:lab(L[k]) for k in K}; vs=sys.argv[2:]
        for k in K: V[k]=voice(names(hears(plain,clean[k]),L[k])); Qs[k]=np.array([n["q"] for n in L[k]]); Y[k]=Qs[k].argmax(1); M[k]=np.array([n["midi"] for n in L[k]])
        R={}; add=lambda n,k,p:R.setdefault(n,{}).__setitem__(k,(int((p[J[k]]==Y[k][J[k]]).sum()),len(J[k])))
        for i,te in enumerate(FO):
            tr=[k for k in K if k not in te]; cat=lambda D_:np.concatenate([D_[k][J[k]] for k in tr if J[k]]); b=fit_bias(cat(V),cat(Qs),cat(M)); pr=fit_prior(cat(Qs),cat(M)); mx=fit_mix([(V[k][J[k]],Qs[k][J[k]],M[k][J[k]]) for k in tr if J[k]]); print("fold",i,"sound x %.2f, habit x %.2f"%tuple(mx.w)); sides={v:teach.load(P/f"folds/{v}_{i}.pt",net) for v in vs}
            for k in te:
                if len(J[k])<5: continue
                has=np.array([[0<=m-o<=tn.FRETS for o in OPEN] for m in M[k]]); pv=np.log(pr[M[k]]/pr[M[k]].sum(1,keepdims=True)); pv=np.where(has,pv,-99); add("as it is (t2)",k,pick(V[k])); add("pitch alone, no sound",k,pick(pv)); add("a bias per string and region",k,pick(np.where(has,V[k]+b[REG[M[k]]],-99))); add("as it is + pitch habit",k,pick(np.where(has,V[k]+pv,-99)))
                ns=[dict(n,voice=v) for n,v in zip(L[k],V[k])]; finger.W["voice"]=0.; add("playability alone",k,np.array([x["string"] if x["string"] is not None else -1 for x in finger.assign([dict(n,voice=None) for n in ns])]))
                finger.W["voice"]=1.2; add("as it is + playability",k,np.array([x["string"] if x["string"] is not None else -1 for x in finger.assign(ns)]))
                Z=mx(V[k],M[k]); add("sound, habit and bias weighed",k,pick(Z))
                for n_,X_ in (("sound, habit and bias weighed + playability",level(Z)),("pitch alone + playability",pv),("as it is + pitch habit + playability",V[k]+pv),("a bias per string and region + playability",V[k]+b[REG[M[k]]])): add(n_,k,np.array([x["string"] if x["string"] is not None else -1 for x in finger.assign([dict(n,voice=x) for n,x in zip(L[k],np.maximum(X_-X_.max(1,keepdims=True),-9))])]))
                for q_,U in (("t2 tuned by this reel's camera",V[k]),("the weighed mix tuned by this reel's camera",level(Z))): tuned(add,q_,k,U,Y[k],J[k])
                for v,s in sides.items(): S=voice(names(hears(s,clean[k] if s.depth==3 else feats(k,s.depth)[0]),L[k])); add("taught: "+v,k,pick(S)); finger.W["voice"]=1.2; add("taught: "+v+" + playability",k,np.array([x["string"] if x["string"] is not None else -1 for x in finger.assign([dict(n,voice=x) for n,x in zip(L[k],S)])]))
        for v in vs:                                                                                          # the taught voice in the small mix; its weights come from the other folds, each heard by the side that never learned from it
            O={}
            for i,te in enumerate(FO):
                s=teach.load(P/f"folds/{v}_{i}.pt",net)
                for k in te: O[k]=voice(names(hears(s,clean[k] if s.depth==3 else feats(k,s.depth)[0]),L[k]))
            for i,te in enumerate(FO):
                mx=fit_mix([(O[k][J[k]],Qs[k][J[k]],M[k][J[k]]) for k in K if k not in te and J[k]]); print(v,"fold",i,"sound x %.2f, habit x %.2f"%tuple(mx.w))
                for k in te:
                    if len(J[k])>=5: Z=mx(O[k],M[k]); tuned(add,"taught: "+v+", tuned by this reel's camera",k,O[k],Y[k],J[k]); tuned(add,"taught: "+v+", weighed, tuned by the camera",k,level(Z),Y[k],J[k]); add("taught: "+v+", habit and bias weighed",k,pick(Z)); add("taught: "+v+", habit and bias + playability",k,np.array([x["string"] if x["string"] is not None else -1 for x in finger.assign([dict(n,voice=x) for n,x in zip(L[k],level(Z))])]))
        ks=sorted(R["as it is (t2)"]); base=np.array([R["as it is (t2)"][k][0]/R["as it is (t2)"][k][1] for k in ks]); fold={k:i for i,v in enumerate(FO) for k in v}; rng=np.random.default_rng(0); rows=[]
        for n,o in R.items():
            x=np.array([o[k][0]/o[k][1] for k in ks]); d=x-base; bt=[d[rng.integers(0,len(d),len(d))].mean() for _ in range(4000)]; rows.append((n,["%.3f"%x.mean(),"%.3f"%(sum(o[k][0] for k in ks)/sum(o[k][1] for k in ks)),"%+.3f"%d.mean(),"%+.2f..%+.2f"%tuple(np.percentile(bt,(2.5,97.5))),"%d/%d"%((d>.02).sum(),(d<-.02).sum())]))
        for a,b in ((x,y) for y in R for x in R if "+ playability" in x and "+ playability" in y and x>y and ("weighed" in y or "taught" in y or "weighed" in x) and "taught" in x):
            d=np.array([R[a][k][0]/R[a][k][1]-R[b][k][0]/R[b][k][1] for k in ks]); bt=[d[rng.integers(0,len(d),len(d))].mean() for _ in range(4000)]; print("    %s minus %s: %+.3f (95 %% %+.2f..%+.2f)"%(a,b,d.mean(),*np.percentile(bt,(2.5,97.5))))
        print(len(ks),"reels,",sum(R["as it is (t2)"][k][1] for k in ks),"certain labels with a choice"); table(rows,("mean reels","all notes","gain","95 %","better/worse"),"right string on held-out reels"); json.dump(R,open(P/"judge_folds.json","w"))
    else:
        from evaluate import DEV,HG,TEST,group; import exp_film; FILM=("killshot","reflections","zeher_yt","zeher_ig"); vs=sys.argv[2:]; A={"as it is (t2)":plain,**{Path(v).stem:teach.load(v,net) for v in vs}}; Z={}
        GT=[k for k in DEV+HG if k[:2]=="gt" and not k.endswith("_di")]+[k for k in TEST if k[:2]=="gt" and not k.endswith("_di")]; dev=set(DEV+HG); grp=lambda k:("dev " if k in dev else "rest ")+k[5:] if k[:2]=="gt" else k
        K=[k for k in L if k not in NEVER and feats(k)]; X=[]; own=[]                                                             # the simple ways, learned from all taught reels
        for k in K: j=lab(L[k]); v=voice(names(hears(plain,feats(k)[0]),L[k])); X+=[(v[i],L[k][i]["q"],L[k][i]["midi"]) for i in j]; own+=[k]*len(j)
        v,q,m=(np.array(x) for x in zip(*X)); b=fit_bias(v,q,m); pr=fit_prior(q,m); pr=np.log(pr/pr.sum(1,keepdims=True)); A["a bias per string and region"]=lambda x,m:np.where(x>-9,x+b[REG[m]],-9.); A["as it is + pitch habit"]=lambda x,m:np.where(x>-9,x+pr[m],-9.); kk=[(np.array([v[i] for i in range(len(X)) if own[i]==k]),np.array([q[i] for i in range(len(X)) if own[i]==k]),np.array([m[i] for i in range(len(X)) if own[i]==k])) for k in K]; mx=fit_mix(kk); print("sound x %.2f, habit x %.2f"%tuple(mx.w)); np.savez(P/"habit.npz",weights=mx.w,habit=mx.pr,bias=mx.b,region=REG); A["sound, habit and bias weighed"]=lambda x,m:np.where(x>-9,level(mx(x,m)),-9.); H_=dict(np.load(P/"habit.npz")); A["the same as a tool: teach.weighed"]=lambda x,m:np.where(x>-9,teach.weighed(np.maximum(x,np.log(.02)),m,H_),-9.); A["pitch alone, no sound"]=lambda x,m:np.where(x>-9,pr[m],-9.); print(len(K),"taught reels,",len(X),"certain labels")
        FO=groups(K); hab={}
        for v in vs:
            v=Path(v).stem[5:]
            if not all((P/f"folds/{v}_{i}.pt").exists() for i in range(NF)): continue
            G=[]
            for i,te in enumerate(FO):
                s=teach.load(P/f"folds/{v}_{i}.pt",net)
                for k in te: j=lab(L[k]); G.append((voice(names(hears(s,feats(k,s.depth)[0]),L[k]))[j],np.array([n["q"] for n in L[k]]).reshape(-1,6)[j],np.array([n["midi"] for n in L[k]])[j]))
            g=fit_mix(G); print(v,"sound x %.2f, habit x %.2f"%tuple(g.w)); np.savez(P/f"habit_{v}.npz",weights=g.w,habit=g.pr,bias=g.b,region=REG); hab["side_"+v+", habit and bias weighed"]=("side_"+v,dict(np.load(P/f"habit_{v}.npz")))
        for n,(v,H1) in hab.items(): A[n]=(A[v],lambda x,m,H1=H1:np.where(x>-9,teach.weighed(np.maximum(x,np.log(.02)),m,H1),-9.))
        for n,s in A.items():
            if isinstance(s,tuple): s,two_=s
            else: two_=None
            fix=two_ if two_ else (lambda x,m:x) if isinstance(s,torch.nn.Module) else s; s=s if isinstance(s,torch.nn.Module) else plain
            for k in GT+list(FILM):
                c=feats(k,s.depth)[0]; r=load(DATA/f"ref/{k[:4] if k[:2]=='gt' else k}.json")["notes"]; end=int(c["T"])/tn.FPS-.1; r=[x for x in r if x["t"]<end]; p=hears(s,c); giv=float(np.mean(fix(voice(names(p,r)),np.array([x["midi"] for x in r])).argmax(1)==[x["string"] for x in r]))
                f=P/f"notes_{k}.json"; nt=json.loads(f.read_text()); S=fix(voice(names(p,nt)),np.array([x["midi"] for x in nt])); ns=[dict(x,voice=v) for x,v in zip(nt,S)]; sp=(r[0]["t"]-.1,min(r[-1]["off"],end)); o=[]
                for w in (0.,1.2): finger.W["voice"]=w; q=score(r,finger.assign([dict(x,voice=v["voice"] if w else None) for x,v in zip(nt,ns)]),span=sp); o.append(q["tab"]["f"])
                Z[n,k]=(giv,o[1],o[0],q["note"]["f"])
                if k in FILM:
                    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); import cv2; d["sharp"]=cv2.imread(str(DATA/f"necks/film_{k}.sharp.png")); m=len(d["joints"]); e,_=exp_film.join([(np.arange(m),d)],m,[dict(x) for x in ns]); Z[n,k]+=(score(r,e,span=sp)["tab"]["f"],)
        for z,t in ((0,"(b,c) right string, told the notes"),(1,"(d) finished tab, sound only"),(2,"    playability only"),(3,"    notes")):
            gs=list(dict.fromkeys(map(grp,GT+list(FILM)))); table([(n,["%.3f"%np.mean([Z[n,k][z] for k in GT+list(FILM) if grp(k)==g]) for g in gs]) for n in A],[g[:11] for g in gs],t)
        table([(n,["%.3f"%Z[n,k][4] for k in FILM]+["%.3f"%np.mean([Z[n,k][4] for k in FILM])]) for n in A],(*FILM,"mean"),"finished tab with the picture"); pickle.dump(Z,open(P/"judge_clips.pkl","wb")); rng=np.random.default_rng(0)
        for z,t in ((0,"right string"),(1,"finished tab, sound only")):
            for S_,nm in ((GT,"held-out player's %d clips"%len(GT)),(list(FILM),"filmed clips")):
                for n in A: x=np.array([Z[n,k][z]-Z["as it is (t2)",k][z] for k in S_]); bt=[x[rng.integers(0,len(x),len(x))].mean() for _ in range(4000)]; print("%s, %s: %-44s %.3f (%+.3f, 95 %% %+.3f..%+.3f, better %d worse %d)"%(t,nm,n,np.mean([Z[n,k][z] for k in S_]),x.mean(),*np.percentile(bt,(2.5,97.5)),(x>.01).sum(),(x<-.01).sum()))
