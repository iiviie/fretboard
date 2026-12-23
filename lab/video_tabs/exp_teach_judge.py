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
    print("%-34s"%head+" ".join("%11s"%c for c in cols)); [print("%-34s"%n+" ".join("%11s"%x for x in v)) for n,v in rows]
def fit_bias(V,q,m,l2=.02):
    """one correction per string and pitch region"""
    r=REG[m]
    def f(b): z=V+b.reshape(4,6)[r]; z=z-z.max(1,keepdims=True); lz=z-np.log(np.exp(z).sum(1,keepdims=True)); return float(-(q*lz).sum(1).mean()+l2*(b**2).sum()/4)
    return minimize(f,np.zeros(24),method="L-BFGS-B").x.reshape(4,6)
def voice(S): return np.where(S>1e-9,np.log(S+.02),-9.)
def fit_prior(q,m):
    """what the pitch alone says: how often each string took it (and its neighbours in pitch) in the taught reels"""
    C=np.zeros((128,6)); np.add.at(C,m,q); k=np.exp(-.5*(np.arange(-6,7)/2.)**2); return np.stack([np.convolve(C[:,s],k,"same") for s in range(6)],1)+.3
def pick(X): return X.argmax(1)
if __name__=="__main__":
    L=reels(); net=tn.load(str(DATA/"models/live/tab.pt")); plain=teach.Side(net,3).eval()
    if sys.argv[1]=="folds":
        K=[k for k in L if k not in NEVER and feats(k)]; FO=groups(K); V={}; Y={}; M={}; Qs={}; clean={k:feats(k)[0] for k in K}; J={k:lab(L[k]) for k in K}; vs=sys.argv[2:]
        for k in K: V[k]=voice(names(hears(plain,clean[k]),L[k])); Qs[k]=np.array([n["q"] for n in L[k]]); Y[k]=Qs[k].argmax(1); M[k]=np.array([n["midi"] for n in L[k]])
        R={}; add=lambda n,k,p:R.setdefault(n,{}).__setitem__(k,(int((p[J[k]]==Y[k][J[k]]).sum()),len(J[k])))
        for i,te in enumerate(FO):
            tr=[k for k in K if k not in te]; cat=lambda D_:np.concatenate([D_[k][J[k]] for k in tr if J[k]]); b=fit_bias(cat(V),cat(Qs),cat(M)); pr=fit_prior(cat(Qs),cat(M)); sides={v:teach.load(P/f"folds/{v}_{i}.pt",net) for v in vs}
            for k in te:
                if len(J[k])<5: continue
                has=np.array([[0<=m-o<=tn.FRETS for o in OPEN] for m in M[k]]); pv=np.log(pr[M[k]]/pr[M[k]].sum(1,keepdims=True)); pv=np.where(has,pv,-99); add("as it is (t2)",k,pick(V[k])); add("pitch alone, no sound",k,pick(pv)); add("a bias per string and region",k,pick(np.where(has,V[k]+b[REG[M[k]]],-99)))
                ns=[dict(n,voice=v) for n,v in zip(L[k],V[k])]; finger.W["voice"]=0.; add("playability alone",k,np.array([x["string"] if x["string"] is not None else -1 for x in finger.assign([dict(n,voice=None) for n in ns])]))
                finger.W["voice"]=1.2; add("as it is + playability",k,np.array([x["string"] if x["string"] is not None else -1 for x in finger.assign(ns)]))
                h=np.zeros(len(ns),int); mid=J[k][len(J[k])//2]                                                       # tuned by the camera on one half of the reel, asked on the other
                for a,z in ((range(mid),range(mid,len(ns))),(range(mid,len(ns)),range(mid))):
                    c=[dict(voice=v.copy()) for v in V[k]]; hear.calibrate(c,[dict(string=int(y)) for y in Y[k]],[i in a and i in J[k] for i in range(len(ns))]); h[list(z)]=np.array([c[i]["voice"].argmax() for i in z],int)
                add("t2 tuned by this reel's camera",k,h)
                for v,s in sides.items(): S=voice(names(hears(s,clean[k]),L[k])); add("taught: "+v,k,pick(S)); finger.W["voice"]=1.2; add("taught: "+v+" + playability",k,np.array([x["string"] if x["string"] is not None else -1 for x in finger.assign([dict(n,voice=x) for n,x in zip(L[k],S)])]))
        ks=sorted(R["as it is (t2)"]); base=np.array([R["as it is (t2)"][k][0]/R["as it is (t2)"][k][1] for k in ks]); fold={k:i for i,v in enumerate(FO) for k in v}; rng=np.random.default_rng(0); rows=[]
        for n,o in R.items():
            x=np.array([o[k][0]/o[k][1] for k in ks]); d=x-base; bt=[d[rng.integers(0,len(d),len(d))].mean() for _ in range(4000)]; rows.append((n,["%.3f"%x.mean(),"%.3f"%(sum(o[k][0] for k in ks)/sum(o[k][1] for k in ks)),"%+.3f"%d.mean(),"%+.2f..%+.2f"%tuple(np.percentile(bt,(2.5,97.5))),"%d/%d"%((d>.02).sum(),(d<-.02).sum())]))
        print(len(ks),"reels,",sum(R["as it is (t2)"][k][1] for k in ks),"certain labels with a choice"); table(rows,("mean reels","all notes","gain","95 %","better/worse"),"right string on held-out reels"); json.dump(R,open(P/"judge_folds.json","w"))
    else:
        from evaluate import DEV,HG,TEST,group; import exp_film; FILM=("killshot","reflections","zeher_yt","zeher_ig"); vs=sys.argv[2:]; A={"as it is (t2)":plain,**{Path(v).stem:teach.load(v,net) for v in vs}}; Z={}
        GT=[k for k in DEV+HG if k[:2]=="gt" and not k.endswith("_di")]+[k for k in TEST if k[:2]=="gt" and not k.endswith("_di")]; dev=set(DEV+HG); grp=lambda k:("dev " if k in dev else "rest ")+k[5:] if k[:2]=="gt" else k
        for n,s in A.items():
            for k in GT+list(FILM):
                c=feats(k)[0]; r=load(DATA/f"ref/{k[:4] if k[:2]=='gt' else k}.json")["notes"]; end=int(c["T"])/tn.FPS-.1; r=[x for x in r if x["t"]<end]; p=hears(s,c); giv=float(np.mean(names(p,r).argmax(1)==[x["string"] for x in r]))
                f=P/f"notes_{k}.json"; nt=json.loads(f.read_text()); S=voice(names(p,nt)); ns=[dict(x,voice=v) for x,v in zip(nt,S)]; sp=(r[0]["t"]-.1,min(r[-1]["off"],end)); o=[]
                for w in (0.,1.2): finger.W["voice"]=w; q=score(r,finger.assign([dict(x,voice=v["voice"] if w else None) for x,v in zip(nt,ns)]),span=sp); o.append(q["tab"]["f"])
                Z[n,k]=(giv,o[1],o[0],q["note"]["f"])
                if k in FILM:
                    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); import cv2; d["sharp"]=cv2.imread(str(DATA/f"necks/film_{k}.sharp.png")); m=len(d["joints"]); e,_=exp_film.join([(np.arange(m),d)],m,[dict(x) for x in ns]); Z[n,k]+=(score(r,e,span=sp)["tab"]["f"],)
        for z,t in ((0,"(b,c) right string, told the notes"),(1,"(d) finished tab, sound only"),(2,"    playability only"),(3,"    notes")):
            gs=list(dict.fromkeys(map(grp,GT+list(FILM)))); table([(n,["%.3f"%np.mean([Z[n,k][z] for k in GT+list(FILM) if grp(k)==g]) for g in gs]) for n in A],[g[:11] for g in gs],t)
        table([(n,["%.3f"%Z[n,k][4] for k in FILM]+["%.3f"%np.mean([Z[n,k][4] for k in FILM])]) for n in A],(*FILM,"mean"),"finished tab with the picture"); pickle.dump(Z,open(P/"judge_clips.pkl","wb"))
