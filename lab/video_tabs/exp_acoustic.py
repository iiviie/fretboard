"""The five listeners' vote was only ever set on electric guitar. What does acoustic guitar want? GuiFiR's training clips of songs that are in neither val nor test, up to 14 a channel.
python exp_acoustic.py hear [MINUTES]     what each listener hears, kept: data/guifir/ears/<clip>.pkl (val too)"""
import sys,time,pickle,subprocess,warnings; warnings.simplefilter("ignore"); import numpy as np
from guifir import labels,song,series,video; from video_tabs.notes import DATA
E=DATA/"guifir/ears"; KEEP=("onset","soft","note","bo","bn","go","gn","d_on","d_n","t_on","t_n")
def chosen():
    V={song(k) for p in ("val","test") for k in labels(p)}; r=np.random.default_rng(0); C={}
    for k in sorted(labels("train")):
        if song(k) not in V: C.setdefault(series(k),{}).setdefault(song(k),[]).append(k)
    o=[]
    for c,S in sorted(C.items()):                                               # a round over the channel's songs at a time, so that no song fills the channel
        S={s:list(r.permutation(v)) for s,v in S.items()}; q=[]
        while len(q)<14 and any(S.values()): q+=[v.pop() for v in S.values() if v]
        o+=q[:14]
    return [str(k) for k in o]
def hear(minutes):
    import soundfile as sf,tab; from video_tabs import hear as ears; E.mkdir(exist_ok=True); t=time.time(); K=[k for k in [*labels("val"),*chosen()] if not (E/f"{k}.pkl").exists()]
    for i,k in enumerate(K):
        if time.time()-t>60*minutes: print("left",len(K)-i,flush=True); return
        w=E/f"{k}.wav"; subprocess.run(["ffmpeg","-v","error","-y","-i",str(video(k)),"-vn","-ar","44100","-ac","1",str(w)],check=True); y,sr=sf.read(w,dtype="float32"); w.unlink(); p=ears.evidence(y,sr,tab.BIG,str(tab.TAB)); f=E/f"{k}.pkl"; pickle.dump({q:np.asarray(p[q],"float16") for q in KEEP},open(f.with_suffix(".part"),"wb")); f.with_suffix(".part").rename(f); print(k,len(y)/sr,flush=True)
    print("left 0",flush=True)
def notes(p,**k):
    """what the rule writes, without the strike test and the bends (those need the sound)"""
    from video_tabs import strum; c,N,z,K,_=strum.rule(p,**k); return [dict(t=c[i]["t"],midi=c[i]["midi"],string=0,fret=0,off=c[i]["t"]+.1) for i in K]
TOL=.22
def once(T,gap=.15):
    """the training labels often name one strike twice in a row"""
    o=[]
    for x in sorted(T,key=lambda x:x["t"]):
        if not any(y["midi"]==x["midi"] and x["t"]-y["t"]<gap for y in o[-8:]): o.append(x)
    return o
def line_up(tol=TOL,need=.6):
    """{clip: (channel, song, capo, truth, share heard)}: which clock, which way of counting and which delay fits what is heard now. The training labels are rough (up to .3 s off, some twice); clips that fit nothing are left out"""
    import cv2; from guifir_tab import truth,match; O={}; L=labels("train"); S=[]
    for k in chosen():
        H=notes(pickle.load(open(E/f"{k}.pkl","rb"))); Q=L[k]; r=cv2.VideoCapture(str(video(k))).get(5); capo=Q[0]["capo"]; best=(-1,)
        for clock in sorted({30.,round(r,3)}):
            for up in sorted({0,capo}):
                U=once(truth([dict(q,tab=[f if f==20 else f+up for f in q["tab"]]) for q in Q]))
                for late in np.arange(-.3,.301,.04): T=[dict(x,t=x["t"]*30/clock+late) for x in U]; m=len(match(T,H,tol=tol)); best=max(best,(m,-abs(late),T,capo),key=lambda b:b[:2])
        m,_,T,capo=best; S.append((m/len(T),k,m,len(T)))
        if len(T)>=10 and m>=need*len(T): O[k]=(series(k),song(k),capo,[dict(x,open=x["fret"]==capo) for x in T],m/len(T))
    pickle.dump(O,open(DATA/"judge/acoustic_truth.pkl","wb")); import collections; print(len(O),"clips lined up,",sum(len(v[3]) for v in O.values()),"notes, by channel",dict(collections.Counter(v[0] for v in O.values()))); v=np.array([s[0] for s in S]); print("share of labels heard, all clips: 10-25-50-75-90%",np.round(np.percentile(v,[10,25,50,75,90]),2)); print({c:round(float(np.mean([s[0] for s in S if series(s[1])==c])),2) for c in sorted({series(s[1]) for s in S})})
NOW=dict(w=(.1,.1,.2,.4,.2),bar=.5,held=.15,drop=.1,r=2)
_P={}
def load_(k):
    if k not in _P: _P[k]=pickle.load(open(E/f"{k}.pkl","rb"))
    return _P[k]
def tries(n=700,seed=0):
    """today's vote, one listener more or less, and random ones around it"""
    r=np.random.default_rng(seed); o=[NOW]; w0=np.array(NOW["w"])
    for i in range(5):
        for f in (0.,.5,1.5,2.,3.): w=w0.copy(); w[i]*=f; o.append(dict(NOW,w=tuple(w/w.sum())))
    for b in (.35,.4,.45,.55,.6): o.append(dict(NOW,bar=b))
    for h in (0.,.08,.25): o.append(dict(NOW,held=h))
    while len(o)<n: w=r.dirichlet(w0*r.choice([4,12,30])+.05); o.append(dict(w=tuple(w),bar=float(r.uniform(.33,.62)),held=float(r.choice([0,.08,.15,.22,.3])),drop=float(r.choice([0,.05,.1,.15])),r=int(r.choice([1,2,2,3]))))
    return o
def judge_(a):
    """[tries, 3]: right, labelled, written at the labelled moments (an open string nobody labelled counts neither way), and the same over whole clips without open strings, for one clip"""
    k,T,capo,tol,C=a; from guifir_tab import f1,f1_whole; o=[]
    for c in C: H=notes(load_(k),**{q:v for q,v in c.items()}); x=f1(T,H,None,capo,tol); y=f1_whole(T,H,None,capo); o.append((x[0],y[0],x[1],x[2],x[3]))
    return np.array(o)
def tune():
    from concurrent.futures import ProcessPoolExecutor; from guifir_tab import truth
    O=pickle.load(open(DATA/"judge/acoustic_truth.pkl","rb")); C=tries(); L=labels("val"); V=[k for k in L if "MindOver" not in k]
    with ProcessPoolExecutor(3) as ex: A=np.stack(list(ex.map(judge_,[(k,v[3],v[2],TOL,C) for k,v in O.items()]))); B=np.stack(list(ex.map(judge_,[(k,truth(L[k],song(k)),L[k][0]["capo"],.10,C) for k in V]))); B2=np.stack(list(ex.map(judge_,[(k,truth(L[k],song(k)),L[k][0]["capo"],.20,C) for k in V])))
    ch=np.array([v[0] for v in O.values()]); vs=np.array([song(k) for k in V]); pickle.dump((C,A,B,B2,ch,vs),open(DATA/"judge/acoustic_tries.pkl","wb")); mean=lambda X,g:np.mean([X[g==c].mean(0) for c in sorted(set(g))],0)          # every channel, every song weighs alike
    a,b,b2=mean(A[:,:,0],ch),mean(B[:,:,0],vs),mean(B2[:,:,0],vs); aw=mean(A[:,:,1],ch); print("today: training clips %.3f, val %.3f, val with slack %.3f"%(a[0],b[0],b2[0]))
    for i in range(1,33): print("  %-60s training %+.3f  val %+.3f  slack %+.3f"%({q:(np.round(v,2).tolist() if q=="w" else round(v,2)) for q,v in C[i].items() if v!=NOW[q]},a[i]-a[0],b[i]-b[0],b2[i]-b2[0]))
    s=a+aw; best=np.argsort(-s)[:8]; print("best on training:"); [print("  ",np.round(C[i]["w"],2).tolist(),{q:round(v,2) for q,v in C[i].items() if q!="w"},"training %+.3f val %+.3f slack %+.3f"%(a[i]-a[0],b[i]-b[0],b2[i]-b2[0])) for i in best]
    g=[]                                                                       # chosen without a channel, scored on it
    for c in sorted(set(ch)): m=ch!=c; i=int(np.argmax(mean(A[m][:,:,0],ch[m])+mean(A[m][:,:,1],ch[m]))); g.append(A[~m][:,i,0].mean()-A[~m][:,0,0].mean())
    print("left-out channels: %+.3f on average, better on %d of %d"%(np.mean(g),sum(x>0 for x in g),len(g))); print("how the two agree over all tries: correlation %.2f"%np.corrcoef(a,b)[0,1])
if __name__=="__main__":
    if sys.argv[1]=="tune": tune()
    if sys.argv[1]=="line": line_up()
    if sys.argv[1]=="hear": print(len(chosen()),"clips chosen of",len({series(k) for k in chosen()}),"channels",flush=True); hear(float(sys.argv[2]) if len(sys.argv)>2 else 60)
