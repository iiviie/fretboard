"""Does it help to make places dearer that the picture shows bare (video_tabs/bare.py)? Kept studies, kept hearing; only the small strips are cut from the videos once more, along the tracks the studies kept.
python exp_bare.py more [MINUTES]     a second set of lessons nobody has used, heard, lined up and looked at (resumes) -> data/bare_fret/train/, more.pkl
python exp_bare.py cut film|val|fresh|more|reel|checked     -> data/bare_fret/small/<clip>.pkl
python exp_bare.py score film|val|fresh|more|reel|checked [PRICE...]     right string and fret without it and with it; fresh+more: both together
python exp_bare.py control strings|upside film|val|fresh+more     the same with a price that knows less
python exp_bare.py why reel T...     what every place of the note at T s costs, and what the whole tab would cost with it there
film: the four filmed clips (another AI's tabs). val: GuiFiR's 26 lessons in standard tuning, every clip's neck numbered with votes that never saw its channel. fresh: lessons of GuiFiR's training part, songs in neither val nor test,
lined up by pitch alone (exp_acoustic.py) before anybody asked about strings here; read after everything was settled on the others. more: drawn after that reading, by rules written before a note of it was heard: from the same songs' list without the clips of `fresh`'s draw, in random order, at most 12 clips a channel and 3 a song,
lined up as `fresh` was (.6 of at least 10 labels heard), the first 60 that pass (only 56 did). reel: the one that asked the question, against another AI's tab; checked: one whose notes were each looked at by hand, starting from our own tab (ids and tabs: data/bare_fret/private.json)"""
import os,sys,pickle,json,warnings; os.environ.setdefault("OMP_NUM_THREADS","1"); warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import bare,finger,eye,follow,watch; from video_tabs.notes import *
import tab,guifir,guifir_tab as g
D=DATA/"bare_fret"; FILM=dict(killshot="kill",reflections="mx",zeher_yt="0",zeher_ig="1"); PRICES=(0.,bare.PRICE)
def even(P): return np.repeat(P.mean(1,keepdims=True),6,1)*(np.arange(25)>0)
CONTROLS=dict(strings=even,upside=lambda P:P[:,::-1])                            # the same price for all six strings of a fret; the neck turned upside down
def fresh(): return pickle.load(open(DATA/"judge/acoustic_truth.pkl","rb"))
def more(): return pickle.load(open(D/"more.pkl","rb"))
def collect(minutes,many=60):
    """hearing is quick, so every clip is heard first; only those whose labels fit what is heard are looked at"""
    import time; from exp_acoustic import once,E as HEARD; t=time.time(); L=guifir.labels("train"); K=[k for k in sorted(pickle.load(open(DATA/"guifir_auto2.pkl","rb"))) if not (HEARD/f"{k}.pkl").exists() and k in L]; K=[K[i] for i in np.random.default_rng(0).permutation(len(K))]
    g.D=D/"train"; O=more() if (D/"more.pkl").exists() else {}; tried=pickle.load(open(D/"more_tried.pkl","rb")) if (D/"more_tried.pkl").exists() else {}
    for k in K:
        ok=[q for q,v in O.items()]; c,s=guifir.series(k),guifir.song(k)
        if len(ok)>=many or time.time()-t>60*minutes: break
        if k in tried or sum(guifir.series(q)==c for q in ok)>=12 or sum(guifir.song(q)==s for q in ok)>=3: continue
        h=g.hear(k); H=h[0][1]; Q=L[k]; r=cv2.VideoCapture(str(guifir.video(k))).get(5); capo=Q[0]["capo"]; best=(-1,)
        for clock in sorted({30.,round(r,3)}):                                    # as exp_acoustic.line_up: which clock, which way of counting, which delay
            for up in sorted({0,capo}):
                U=once(g.truth([dict(q,tab=[f if f==20 else f+up for f in q["tab"]]) for q in Q]))
                for late in np.arange(-.3,.301,.04): T=[dict(x,t=x["t"]*30/clock+late) for x in U]; m=len(match(T,H,tol=.22)); best=max(best,(m,-abs(late),T),key=lambda b:b[:2])
        m,_,T=best; tried[k]=(m,len(T)); good=len(T)>=10 and m>=.6*len(T)
        if good: O[k]=(c,s,capo,[dict(x,open=x["fret"]==capo) for x in T],m/len(T)); pickle.dump(h,open(D/f"train/{k}.hear.pkl","wb"))
        pickle.dump(O,open(D/"more.pkl","wb")); pickle.dump(tried,open(D/"more_tried.pkl","wb"))
    else: many=len(O)                                                            # none left to try: 56 passed
    left=[k for k in O if not (D/f"train/{k}.look.pkl").exists()]; print("heard",len(tried),"taken",len(O),"to look at",len(left),flush=True)
    for k in left:
        if time.time()-t>60*minutes or len(O)<many: break
        r=g.look(k); f=D/f"train/{k}.look.pkl"; pickle.dump(r,open(f.with_suffix(".part"),"wb")); f.with_suffix(".part").rename(f)
def clips(part):
    if "+" in part: return [k for p in part.split("+") for k in clips(p)]
    if part=="film": return list(FILM)
    if part=="val": return [k for k in guifir.labels("val") if guifir.song(k) not in guifir.TUNED]
    if part in("fresh","more"): return [k for k in (fresh if part=="fresh" else more)() if (D/f"train/{k}.look.pkl").exists()]
    return ours()[part]
def ours(): return json.loads((D/"private.json").read_text())
def load_(part,k):
    """what was heard, how many frames, the studies, the video"""
    if part=="film":
        d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); d["sharp"]=cv2.imread(str(DATA/f"necks/film_{k}.sharp.png")); n=len(d["joints"]); return [("",[{**x,"how":x.get("how","pick")} for x in pickle.load(open(DATA/"judge/voiced2.pkl","rb"))[k]])],n,[(np.arange(n),d)],DATA/f"astra/{FILM[k]}.mp4"
    if part in("reel","checked"): n,seen,_=pickle.load(open(DATA/f"seen3/{k}.pkl","rb")); return pickle.load(open(DATA/f"heard7/{k}.pkl","rb"))[0],n,seen,DATA/f"reels/{k}.mp4"
    P=g.D if part=="val" else D/"train"; h=[(a,ns) for a,ns,_ in pickle.load(open(P/f"{k}.hear.pkl","rb"))]; n,seen,_,_=pickle.load(open(P/f"{k}.look.pkl","rb"))
    if part=="val": [d.update(eye=v) for (_,d),v in zip(seen,pickle.load(open(P/f"{k}.votes_new.pkl","rb")))]
    return h,n,seen,guifir.video(k)
def cut(d,x):
    """the small strip of one frame, as eye.study_frames keeps it"""
    i,x=x; C,W,L=d["cut"],d["W"],d["cut"]["L"]; X=np.arange(L)*1.; y=np.tile(np.arange(W)[:,None]*1.,(1,L))
    for top,bot in reversed(C["bent"]): y=top+(y/W-.2)/.6*(bot-top)
    a,b=np.empty((2,W,L),"float32"); follow.through(np.diag([C["fx"],C["fx"],1])@C["M"][i]@C["A"],X,y,a,b); return cv2.resize(cv2.remap(x,a,b,cv2.INTER_LINEAR),bare.SIZE,interpolation=cv2.INTER_AREA)
def strips(part):
    (D/"small").mkdir(parents=True,exist_ok=True)
    for k in clips(part):
        f=D/f"small/{k}.pkl"
        if f.exists(): continue
        _,n,seen,v=load_(part,k); F=watch.frames(v); y0,y1,x0,x1=watch.picture_box(F); F=F[:,y0:y1,x0:x1]; B=watch.Bright(F); pickle.dump([np.stack(follow.each(lambda i:cut(d,(i,B[idx[i]])),range(min(len(idx),len(d["cut"]["M"]))))) for idx,d in seen],open(f,"wb"))
def truth(part,k):
    if part in("reel","checked"): T=load(DATA/ours()["against"][k]); T=T["notes"] if isinstance(T,dict) else T; return [{**x,"off":x.get("off",x["t"]+.2),"open":x["fret"]==0} for x in T],0
    if part=="film": return [{**x,"open":x["fret"]==0} for x in load(DATA/f"ref/{k}.json")["notes"]],0
    if part=="val": L=guifir.labels("val")[k]; return g.truth(L,guifir.song(k)),L[0]["capo"]
    _,_,capo,T,_=next(q[k] for q in (fresh(),more()) if k in q); return T,capo
def one(a):
    """per price: (F of right string and fret, {true note: its place was right}, how many notes moved, neck sure)"""
    part,k,V,name=a; real=bare.prices; h,n,seen,_=load_(part,k); [d.update(small=s) for (_,d),s in zip(seen,pickle.load(open(D/f"small/{k}.pkl","rb")))]; T,capo=truth(part,k); o=[]; was=None
    if name: bare.prices=lambda *q:CONTROLS[name](real(*q))
    for v in V:
        bare.PRICE=v; done,hand,cams,_=tab.join(h,n,seen); E=[x for x in done[0] if x.get("fret") is not None]; at=[(x["string"],x["fret"]) for x in E]; was=was or at
        if part in("film","reel","checked"): s=score(T,E,span=(T[0]["t"]-.1,T[-1]["off"])); f=s["tab"]["f"],s["note"]["f"]; tol=.08
        else: tol=.1 if part=="val" else .22; f=g.f1(T,E,g.TUNES,capo,tol)[0],g.f1(T,E,None,capo,tol)[0]
        o.append((*f,{i:g.TUNES(T[i],E[j]) for i,j in match(T,E,tol=tol)},sum(x!=y for x,y in zip(at,was)),len(E),[c.get("sure") for c in cams]))
    bare.prices=real; return k,capo,o
def control(part,name):
    """the price as it is against one that knows less (CONTROLS): does it matter which string is bare, or only which fret?"""
    report(part,PRICES,name)
def chance(a,b):
    """how often a fair coin is at least this lopsided"""
    from math import comb; n=a+b; return min(1.,2*sum(comb(n,i) for i in range(max(a,b),n+1))/2**n)
def report(part,V,name=""):
    if V[0]!=0: V=(0.,*V)
    with ProcessPoolExecutor(3) as ex: R=list(ex.map(one,[(part,k,V,name) for k in clips(part)]))
    song=(lambda k:k) if part in("film","reel","checked") else guifir.song; pickle.dump(R,open(D/f"score_{part}{name and '_'+name}.pkl","wb"))
    for name,Q in ((part,R),("  without a capo",[r for r in R if not r[1]]),("  with one",[r for r in R if r[1]])):
        if not Q or (len(Q)==len(R) and name!=part): continue
        print("%s: %d clips, %d songs, %d true notes heard | notes %.3f, right string and fret %.3f, of the heard ones %.3f in the right place"%(name,len(Q),len({song(r[0]) for r in Q}),sum(len(r[2][0][2]) for r in Q),np.mean([r[2][0][1] for r in Q]),np.mean([r[2][0][0] for r in Q]),np.mean([x for r in Q for x in r[2][0][2].values()])))
        for j,v in enumerate(V[1:],1):
            up=[sum(r[2][j][2].get(i,False) and not x for i,x in r[2][0][2].items()) for r in Q]; dn=[sum(x and not r[2][j][2].get(i,True) for i,x in r[2][0][2].items()) for r in Q]; e=[np.mean([r[2][j][0]-r[2][0][0] for r in Q if song(r[0])==s]) for s in sorted({song(r[0]) for r in Q})]
            print("   price %.1f: %.3f | %d notes better, %d worse (chance %.3f) | per song %+.3f (95%% %+.3f..%+.3f), better on %d, worse on %d | %d of %d notes moved"%(v,np.mean([r[2][j][0] for r in Q]),sum(up),sum(dn),chance(sum(up),sum(dn)),np.mean(e),*g.spread(e),sum(x>1e-9 for x in e),sum(x<-1e-9 for x in e),sum(r[2][j][3] for r in Q),sum(r[2][j][4] for r in Q)))
    if len(V)==2: [print("   %-28s %.3f -> %.3f"%(r[0],r[2][0][0],r[2][1][0])) for r in R if abs(r[2][0][0]-r[2][1][0])>1e-9]
def why(part,times):
    for k in clips(part):
        h,n,seen,_=load_(part,k); [d.update(small=s) for (_,d),s in zip(seen,pickle.load(open(D/f"small/{k}.pkl","rb")))]; A,K=finger.assign,[]; finger.assign=lambda ns,see=None,**w:(K.append([dict(x) for x in ns]),A(ns,see,**w))[1]
        done,hand,cams,_=tab.join(h,n,seen); finger.assign=A; ns=K[-len(h)]; near,P=eye.seer(hand),bare.prices(seen,cams,hand); see=bare.seer(seen,cams,hand); finger.W["voice"]=tab.VOICE; best=A(ns,see,full=True)[1]
        for t in times:
            i=min(range(len(ns)),key=lambda i:abs(ns[i]["t"]-t)); x,y=ns[i],done[0][i]; v=near(x["t"]); w=P[int(round((x["t"]+.03)*watch.FPS))]; print("%.2f s, written %s%d (%s), hand over %s"%(x["t"],NAMES[y["string"]],y["fret"],x["how"],np.round(hand[int(round((x["t"]+.03)*watch.FPS))],1)))
            for s in range(6):
                f=x["midi"]-OPEN[s]
                if not 0<=f<=22: continue
                q=[dict(z) for z in ns]; u=np.full(6,-1e4); u[s]=0. if x.get("voice") is None else x["voice"][s]; q[i]["voice"]=u          # no other string will do for this note
                print("    %s%-2d  far from the hand %.2f  bare %.2f  sound %+.2f  open or high %.2f | the whole tab with it: %+.2f"%(NAMES[s],f,0. if v is None else v[s,f],w[s,f],0. if x.get("voice") is None else -tab.VOICE*x["voice"][s],finger.W["open"] if f==0 else finger.W["high"]*f,A(q,see,full=True)[1]-best))
if __name__=="__main__":
    if sys.argv[1]=="why": why(sys.argv[2],[float(t) for t in sys.argv[3:]])
    if sys.argv[1]=="more": collect(float(sys.argv[2]) if len(sys.argv)>2 else 1.)
    if sys.argv[1]=="cut": strips(sys.argv[2])
    if sys.argv[1]=="control": control(sys.argv[3],sys.argv[2])
    if sys.argv[1]=="score": report(sys.argv[2],tuple(map(float,sys.argv[3:])) or PRICES)
