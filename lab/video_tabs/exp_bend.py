"""Bends against slides, hammer-ons, vibrato and plain notes: IDMT-SMT-Guitar dataset2, every note labelled with the fret pressed. Limits are looked for on half of the files, shown on the other half.
python exp_bend.py shapes | limits | clips"""
import os,sys,glob,pickle,json,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import numpy as np, soundfile as sf, xml.etree.ElementTree as E
from pathlib import Path
from video_tabs import bend; from video_tabs.notes import *
D=Path.home()/"datasets/idmt-guitar/dataset2"; P=DATA/"judge/bend_shapes.pkl"
def files():
    for f in sorted((D/"annotation").glob("*.xml")):
        r=E.parse(f).getroot(); w=D/"audio"/(f.stem+".wav"); ev=[{c.tag:c.text for c in e} for e in r.iter("event")]
        if w.exists() and any(e["expressionStyle"] in ("BE","SL","VI","HA") for e in ev): yield f.stem,w,ev
def one(a):
    k,w,ev=a; y,sr=sf.read(w,dtype="float32",always_2d=True); M=bend.ready(y.mean(1),sr); N=[dict(t=float(e["onsetSec"]),off=float(e["offsetSec"]),midi=int(e["pitch"]),kind=e["expressionStyle"],exc=e["excitationStyle"]) for e in ev]; N.sort(key=lambda n:n["t"]); tune=bend.tuning(M,[n for n in N if n["kind"]=="NO"]); o=[]
    for i,n in enumerate(N):
        nx=min([m["t"] for m in N if m["t"]>n["t"]+.03],default=9e9); together=sum(abs(m["t"]-n["t"])<.04 for m in N)
        for up in (0,1,2):                                                              # the ears may have named the pressed fret or what was reached
            r=bend.follow(M,n["t"],n["midi"]+up,min(.83,min(nx,n["off"]+.1)-n["t"]+bend.LEAD)); o.append(dict(file=k,**n,up=up,alone=together==1,tune=tune,x=None if r is None else r[0]))
    return o
def table(R,lim):
    from collections import defaultdict
    H=defaultdict(list)
    for x in R:
        if not x["alone"] or x["exc"]=="MU" and x["kind"]=="NO": continue
        if x["up"] and x["kind"]!="BE": continue
        s=None if x["x"] is None else bend.judge(x["x"],x["tune"],lim); b=s is not None; H[x["kind"],x["up"]].append(b); 
        if x["kind"]=="BE" and b: H["fret right",x["up"]].append(round(s["start"])==x["midi"])
    return H
if __name__=="__main__":
    c=sys.argv[1]
    if c=="shapes":
        from concurrent.futures import ProcessPoolExecutor
        with ProcessPoolExecutor(2) as ex: R=[x for o in ex.map(one,files()) for x in o]
        pickle.dump(R,open(P,"wb")); print(len(R)//3,"notes")
    if c in("shapes","limits"):
        R=pickle.load(open(P,"rb")); F=sorted({x["file"] for x in R}); half=set(F[::2]); A=[x for x in R if x["file"] in half]; B=[x for x in R if x["file"] not in half]; import itertools
        def worth(R,l): H=table(R,l); f=lambda k:np.mean(H[k,0]) if H[k,0] else 0.; return np.mean([np.mean(H["BE",u]) for u in (0,1,2)])-.7*f("SL")-.7*f("HA")-1.*f("VI")-2.*f("NO")
        G=[dict(bend.LIM,rise=a,slow=b,even=e,touch=t,hold=h) for a,b,e,t,h in itertools.product((.7,.8,.9),(.02,.035,.05),(0.,.13,.17),(.03,.045,.06),(.09,.13))]; best=max(G,key=lambda l:worth(A,l))
        for name,l in (("as set",bend.LIM),("best on this half",best)):
            for h,Q in (("limits' half",A),("other half",B)): H=table(Q,l); print("%-18s %-13s"%(name,h),{f"{k} heard {u:+d}" if k=="BE" else k if not u else f"{k} {u:+d}":"%d of %d"%(sum(v),len(v)) for (k,u),v in sorted(H.items())})
            print("   ",l)
    if c=="clips":
        W=pickle.load(open(DATA/"judge/voiced2.pkl","rb"))
        for k in ("killshot","reflections","zeher_yt","zeher_ig"):
            y,sr=sf.read(DATA/f"sep2/kimmega/{k}/guitar.wav",dtype="float32",always_2d=True); T=json.load(open(DATA/f"ref/{k}.json"))["notes"]; sp=(T[0]["t"]-.1,T[-1]["off"]); a=[dict(n) for n in W[k]]; b=bend.find(a,y.mean(1),sr); print("%-12s notes %.3f -> %.3f"%(k,score(T,a,span=sp)["note"]["f"],score(T,b,span=sp)["note"]["f"]),"| bends written at",[(round(n["t"],2),n["midi"],n["peak"],next((t["sym"] for t in T if abs(t["t"]-n["t"])<.08),"-")) for n in b if n.get("how")=="bend" and "peak" in n],"| in the tab:",[(t["t"],t["sym"]) for t in T if "b" in str(t["sym"])])
    if c=="hear":                                                                       # what our five listeners make of the labelled licks and of player 3 (heavy: through gpulock)
        import time; from video_tabs import hear as ears; import tab; H=DATA/"judge/bend_heard.pkl"; R=pickle.load(open(H,"rb")) if H.exists() else {}; t=time.time()
        W=[(k,w) for k,w,_ in files()]+[(f"gt{i:02d}_{v}",DATA/f"audio/gt{i:02d}_{v}.wav") for i in range(1,13) for v in ("amp","mix")]
        for k,w in W:
            if k in R or not w.exists(): continue
            if time.time()-t>60*float(sys.argv[2]): print("left",sum(q not in R for q,_ in W)); break
            y,sr=sf.read(w,dtype="float32",always_2d=True); R[k]=ears.guitars(y,sr,tab.BIG,str(tab.TAB))[0][1]; pickle.dump(R,open(H,"wb"))
        else: print("all heard",len(R))
    if c=="end":
        R=pickle.load(open(DATA/"judge/bend_heard.pkl","rb")); G={}; E_=dict((k,(w,ev)) for k,w,ev in files()); seen=[]
        for k,ns in R.items():
            if k in E_: w,ev=E_[k]; T=[note(float(e["onsetSec"]),float(e["offsetSec"]),6-int(e["stringNumber"]),int(e["fretNumber"]),kind=e["expressionStyle"]) for e in ev if e["expressionStyle"]!="DN"]; g="licks with bends" if any(e["expressionStyle"]=="BE" for e in ev) else "licks without"
            else: w=DATA/f"audio/{k}.wav"; T=load(DATA/f"ref/{k[:4]}.json")["notes"]; g="player 3"
            y,sr=sf.read(w,dtype="float32",always_2d=True); b=bend.find(ns,y.mean(1),sr); G.setdefault(g,[]).append((score(T,ns)["note"]["f"],score(T,b)["note"]["f"]))
            for n in b:
                if n.get("how")=="bend" and "peak" in n and k in E_: q=min(T,key=lambda t:abs(t["t"]-n["t"])); seen.append((q["kind"] if abs(q["t"]-n["t"])<.15 else "nothing there",n["peak"]-n["midi"]))
            G.setdefault(g+": marked, per clip",[]).append((sum(n.get("how")=="bend" for n in ns),sum(n.get("how")=="bend" and "peak" in n for n in b)))
        for g,v in G.items(): print("%-34s %3d clips  before %.3f  after %.3f"%(g,len(v),*np.mean(v,0)))
        from collections import Counter; print("written as bends, by what they are:",Counter(seen))
