"""The whole pipeline on GuiFiR-Vid (rules in guifir.py): sound and picture of each clip once, kept, then numbered, fingered and scored.
python guifir_tab.py hear|look val|test [MINUTES [SHARD OF]]   |   python guifir_tab.py late val|test (once, after hear)   |   python guifir_tab.py score val|test [clips]   |   python guifir_tab.py revote val|test TAG NET.pt [NET2.pt], then EYE=TAG ... score"""
import os,sys,time,json,pickle,subprocess,warnings; warnings.simplefilter("ignore"); os.environ.setdefault("OMP_NUM_THREADS","2"); import numpy as np
from guifir import labels,video,rulers,place,fret,song,series,OUT,TUNED; from video_tabs.notes import *
D=DATA/"guifir"; D.mkdir(exist_ok=True); 
def truth(Q,g=None):
    """the tab as notes, frets from the nut: an open string under a capo sounds at the capo's fret. g: the song, whose strings may be tuned otherwise than written: only the pitch moves"""
    d=TUNED.get(g,(0,)*6); return [dict(note(q["t"],q["t"]+.3,s,f),midi=OPEN[s]+f+d[s],open=f==q["capo"]) for q in Q for s,f in enumerate(q["tab"]) if f!=20]
def hear(k):
    import soundfile as sf,tab; from video_tabs import hear as ears; w=D/f"{k}.wav"; subprocess.run(["ffmpeg","-v","error","-y","-i",str(video(k)),"-vn","-ar","44100","-ac","2",str(w)],check=True); y,sr=sf.read(w,dtype="float32",always_2d=True); w.unlink(); return ears.guitars(y.mean(1,keepdims=True),sr,tab.BIG,str(tab.TAB))
EYES=dict(first="gA_4000",second="gB_1000",rest="gC_2000")                   # our own eye after GuiFiR's train clips: without the channels W Y B M, without V S N U J, and from all that could be labelled (W Y N S U and three of their own)
def eye_for(k):
    """weights that never saw this clip's channel"""
    s=series(k); return str(DATA/f"models/board/{EYES['first' if s in 'WY' else 'second' if s in 'NSU' else 'rest']}.pt")
def look(k):
    from video_tabs import find,boardnet as bn; w=eye_for(k); find._net.setdefault(w,None); find._net[w]=find._net[w] or bn.load(w); find._net["n"]=find._net[w]
    from video_tabs import watch,views                                         # tab.see, keeping where the picture was cut out
    F=watch.frames(video(k)); y0,y1,x0,x1=watch.picture_box(F); raw=F[:,y0:y1,x0:x1]; f,_=watch.brighten(raw); return (len(f),*views.look(f,raw),dict(x0=int(x0),y0=int(y0),width=int(F.shape[2])))
def turn(what,part,minutes,shard=0,of=1):
    t=time.time(); K=list(labels(part))[shard::of]; T=[k for k in K if not (D/f"{k}.{what}.pkl").exists()]
    for i,k in enumerate(T):
        if time.time()-t>60*minutes: print("left",len(T)-i,flush=True); return
        z=time.time()
        try: r=(hear if what=="hear" else look)(k)
        except Exception as e: print(k,"FAILED",type(e).__name__,e,flush=True); raise
        f=D/f"{k}.{what}.pkl"; pickle.dump(r,open(f.with_suffix(".part"),"wb")); f.with_suffix(".part").rename(f); print(k,"%.0f s"%(time.time()-z),flush=True)
    print("left 0",flush=True)
def one(a):
    import tab; k,Q,blind=a; h=[(g,ns) for g,ns,_ in pickle.load(open(D/f"{k}.hear.pkl","rb"))]
    if blind: n,seen,lost=0,[],[]
    else:
        n,seen,lost,_=pickle.load(open(D/f"{k}.look.pkl","rb")); tag=os.environ.get("EYE")
        if tag:                                                                  # another eye's votes (revote)
            for t in tag.split("+"):                                             # "old+new": both vote
                for j,((_,d),v) in enumerate(zip(seen,pickle.load(open(D/f"{k}.votes_{t}.pkl","rb")))): d["eye"]=v if t==tag.split("+")[0] else d["eye"]+v
    done,hand,cams,_=tab.join(h,n,seen); E=[dict(x) for x in done[0] if x.get("fret") is not None]; return k,E,cams,tab.said(done,seen,cams),lost,len(seen)
def late(part):
    """how late a song's labels come (the cursor of some channels runs behind the sound): one delay per song, at most .2 s, from the notes heard without the picture, the same for every method"""
    f=DATA/f"judge/guifir_late_{part}.json"; f.unlink(missing_ok=True); L=labels(part); O={}
    for g in sorted({song(k) for k in L}):
        K=[k for k in L if song(k)==g]; H={k:pickle.load(open(D/f"{k}.hear.pkl","rb"))[0][1] for k in K}; T={k:truth(L[k],g) for k in K}; v={round(float(w),2):sum(len(match([dict(x,t=x["t"]+w) for x in T[k]],H[k],tol=.06)) for k in K) for w in np.arange(-.2,.201,.02)}; O[g]=max(v,key=lambda w:(v[w],-abs(w)))
    f.write_text(json.dumps(O)); print(part,"delay by song:",O)
TUNES=lambda a,b:a["string"]==b["string"] and a["fret"]==b["fret"]
def revote(part,tag,*nets):
    """the numbering votes of other weights on the kept studies -> <clip>.votes_<tag>.pkl. nets: FIRST.pt SECOND.pt, the two trainings that each left half of the channels out: a clip gets the one that never saw its channel"""
    from video_tabs import watch,boardnet as bn,find; from guifir import FOLD; N=[bn.load(w) for w in nets]; t=time.time()
    for k in labels(part):
        f=D/f"{k}.votes_{tag}.pkl"
        if f.exists() or not (D/f"{k}.look.pkl").exists(): continue
        i=0 if len(N)==1 or series(k) in FOLD["first"] else 1; n,seen,lost,box=pickle.load(open(D/f"{k}.look.pkl","rb")); F=watch.frames(video(k)); y0,y1,x0,x1=watch.picture_box(F); raw=F[:,y0:y1,x0:x1]; pickle.dump([find.votes(raw[idx],d,n=N[i]) for idx,d in seen],open(f,"wb"))
    print(tag,"votes","%.0f s"%(time.time()-t))
def f1(T,E,by=None,capo=0,tol=.10):
    """(F, right, truth, ours counted) at labelled moments: elsewhere nobody can judge us, and an open string of ours that no label names counts neither way, for the labels often leave open strings out"""
    t=np.unique([x["t"] for x in T]); E=[x for x in E if len(t) and np.abs(t-x["t"]).min()<=tol]; hit={j for _,j in match(T,E,tol=tol)}; E=[x for j,x in enumerate(E) if j in hit or x["midi"] not in [o+capo for o in OPEN]]; M=match(T,E,tol=tol,by=by); return 2*len(M)/max(1,len(T)+len(E)),len(M),len(T),len(E)
def f1_whole(T,E,by=None,capo=0):
    """the companion: over the whole clip, without any note at an open string's pitch on either side. Sees false notes between the labels"""
    o=[x+capo for x in OPEN]; T=[x for x in T if x["midi"] not in o]; E=[x for x in E if x["midi"] not in o]; M=match(T,E,tol=.10,by=by); return 2*len(M)/max(1,len(T)+len(E)),len(M),len(T),len(E)
def spread(v): r=np.random.default_rng(0); v=np.array(v); return np.percentile([r.choice(v,len(v)).mean() for _ in range(4000)],[2.5,97.5]) if len(v)>1 else (np.nan,np.nan)
def score_(part,pick=None):
    from concurrent.futures import ProcessPoolExecutor
    L=labels(part); K=[k for k in L if (D/f"{k}.hear.pkl").exists() and (pick is None or series(k) in pick)]; S=[k for k in K if (D/f"{k}.look.pkl").exists()]; assert part=="val" or len(S)==len(K),"test is read whole or not at all"
    with ProcessPoolExecutor(3) as ex: B=dict((r[0],r) for r in ex.map(one,[(k,L[k],True) for k in K])); V=dict((r[0],r) for r in ex.map(one,[(k,L[k],False) for k in S]))
    def rows(X,K): return {k:(f1(truth(L[k],song(k)),X[k][1],None,L[k][0]["capo"]),f1(truth(L[k],song(k)),X[k][1],TUNES,L[k][0]["capo"]),f1_whole(truth(L[k],song(k)),X[k][1],None,L[k][0]["capo"]),f1_whole(truth(L[k],song(k)),X[k][1],TUNES,L[k][0]["capo"]),f1(truth(L[k],song(k)),X[k][1],None,L[k][0]["capo"],.2),f1(truth(L[k],song(k)),X[k][1],TUNES,L[k][0]["capo"],.2)) for k in K}
    def say(name,Z):
        m=lambda i:np.mean([z[i][0] for z in Z.values()]); G=sorted({song(k) for k in Z}); by=[np.mean([Z[k][1][0] for k in Z if song(k)==g]) for g in G]; n=sum(z[0][2] for z in Z.values()); h=sum(z[0][1] for z in Z.values()); w=sum(z[1][1] for z in Z.values())
        print("%-26s %3d clips %2d songs | notes %.3f tab %.3f (songs weighed alike %.3f, 95%% %.3f..%.3f) | of %d labelled notes heard %.3f, on the right string and fret %.3f | whole clips, no open strings: notes %.3f tab %.3f | with .2 s slack: notes %.3f tab %.3f, heard %.3f"%(name,len(Z),len(G),m(0),m(1),np.mean(by),*spread(by),n,h/n,w/n,m(2),m(3),m(4),m(5),sum(z[4][1] for z in Z.values())/n))
    odd=[k for k in K if song(k) in TUNED]; P={}
    for name,X,C in (("sound alone",B,K),("sound alone, same clips",B,S),("with picture",V,S)):
        if not C or name.endswith("same clips") and len(S)==len(K): continue
        P[name]=rows(X,C); say(name,P[name])
        if any(k in odd for k in C): say(name+", std tuning",{k:z for k,z in P[name].items() if k not in odd})
    if S:
        b=P.get("sound alone, same clips",P["sound alone"]); v=P["with picture"]; G=sorted({song(k) for k in S}); d=[np.mean([v[k][1][0]-b[k][1][0] for k in S if song(k)==g]) for g in G]; print("the picture adds, per song: %+.3f (95%% %+.3f..%+.3f); better on %d songs, worse on %d, of %d"%(np.mean(d),*spread(d),sum(x>.005 for x in d),sum(x<-.005 for x in d),len(d)))
        U=rulers(part); c=[]
        for k in S:
            _,E,cams,said,lost,_=V[k]; g=[x for x in cams if not x.get("no_neck")]; e=None
            if g and k not in OUT: n,seen,_,box=pickle.load(open(D/f"{k}.look.pkl","rb")); x=g[0]; idx,s=seen[x["camera"]]; e=off(L[k],U[k],idx,s,x["law"],box)
            c.append((k,e,g[0]["chance"] if g else None,bool(g and g[0]["sure"])))
            if part=="val" or "clips" in sys.argv: print("  %-26s %-14s notes %.2f tab %.2f (sound alone %.2f) neck %s chance %s %s %s"%(k,series(k),v[k][0][0],v[k][1][0],b[k][1][0],"-" if e is None else "%+.1f"%e,c[-1][2],said[0],"; ".join(lost)[:60]))
        c=[x for x in c if x[0] not in OUT]; print("numbering right %d of %d clips; sure on %d, right on %d of them; no neck found on %d"%(sum(x[1] is not None and abs(x[1])<.5 for x in c),len(c),sum(x[3] for x in c),sum(x[3] and x[1] is not None and abs(x[1])<.5 for x in c),sum(x[1] is None for x in c)))
    pickle.dump(dict(blind=B,video=V),open(DATA/f"judge/guifir_tab_{part}.pkl","wb"))
def off(Q,U,idx,s,law,box):
    """middle difference, in frets, between our numbering and the labels': points along our strip, put back into the picture as find.votes does it, read by the labelled corners"""
    from video_tabs import frets,watch; e=[]; C,W,N=s["cut"],s["W"],s["cut"]["L"]; at={int(i):j for j,i in enumerate(idx)}; x=np.linspace(.03,.97,40)*N; r=frets.inverse(law,x)
    for q in Q[::max(1,len(Q)//6)]:
        i=at.get(int(q["shown"]*watch.FPS))
        if i is None or i>=len(C["M"]): continue
        y=np.full(len(x),W/2.)
        for top,bot in reversed(C["bent"]): y=top[x.astype(int)]+(y/W-.2)/.6*(bot[x.astype(int)]-top[x.astype(int)])
        p=np.diag([C["fx"],C["fx"],1])@C["M"][i]@C["A"]@np.stack([x,y,np.ones_like(x)]); p=(p[:2]/p[2]).T; p=(p+(box["x0"],box["y0"]))*q["size"][0]/box["width"]; n,v=fret(q,p,U); g=(n>.5)&(n<U[0]-.5)&(np.abs(v-.5)<.8)&np.isfinite(r); e+=list((r-n)[g])
    return float(np.median(e)) if len(e)>20 else None
if __name__=="__main__":
    if sys.argv[1]=="late": late(sys.argv[2])
    elif sys.argv[1]=="revote": revote(*sys.argv[2:])
    elif sys.argv[1]=="score": score_(sys.argv[2])
    else: turn(sys.argv[1],sys.argv[2],float(sys.argv[3]) if len(sys.argv)>3 else 60,*map(int,sys.argv[4:6]))
