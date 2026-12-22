"""The evidence sheet: what a language model gets instead of the video. One line per candidate note, letters for clips so that nothing gives
the song away.   python handover.py OUTDIR   then   python handover.py OUTDIR --score answers.json"""
import sys,json,pickle,numpy as np,warnings; warnings.simplefilter("ignore")
from pathlib import Path
from evaluate import clip; from exp_three import fuse,KS; from video_tabs import judge; from video_tabs.notes import *
CLIPS=dict(A="reflections",B="gt02_mix",C="avivi_both",D="killshot",E="gt04_mix",F="zeher_yt",G="gt07_mix",I="gt06_mix"); P="C C# D D# E F F# G G# A A# B".split(); W=(.4,.2,.4); BAR=.47
name=lambda m:P[m%12]+str(m//12-1)
def sheet(k):
    d=pickle.load(open(DATA/f"judge/three_{k}.pkl","rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; c=[n for n in fuse(p,W,.2,.15) if d["span"][0]<=n["t"]<=d["span"][1]]; C=[(int(round(n["t"]*judge.FPS)),n["midi"]-judge.LOW) for n in c]
    O=.4*np.maximum(p["onset"],p["soft"])+.2*p["bo"]+.4*np.minimum(1,1.6*p["go"]); E=judge.echoes(O,C); N=np.maximum(p["note"],p["gn"])
    for i,(n,(t,m)) in enumerate(zip(c,C)):
        s=slice(max(0,t-3),t+4); e=t+1
        while e<len(N) and N[e,m]>.3 and e-t<250: e+=1
        n.update(id=i,ear=int(99*max(p["onset"][s,m].max(),p["soft"][s,m].max())),bp=int(99*p["bo"][s,m].max()),big=int(99*min(1,1.6*p["go"][s,m].max())),off=e/judge.FPS,rang=int(99*N[max(0,t-6):max(1,t-1),m].min()),echo=int(99*min(1,E[i,1]*1.0)),like=int(99*E[i,0]),draft=n["conf"]>=BAR and N[t:t+6,m].max()>=.35)
    return c,d
def text(c):
    o=["id time pitch | ear bp big | ring len | echo like | draft"]; last=-9
    for n in c:
        gap="" if n["t"]-last<.035 else "\n" if n["t"]-last>.6 else ""
        o.append(f"{gap}{n['id']} {n['t']:.2f}{'=' if n['t']-last<.035 else ''} {name(n['midi'])} | {n['ear']} {n['bp']} {n['big']} | {n['rang']} {n['off']-n['t']:.2f} | {n['echo']} {n['like']} | {'YES' if n['draft'] else 'no'}"); last=n["t"]
    return "\n".join(o)
if __name__=="__main__":
    out=Path(sys.argv[1]); out.mkdir(parents=True,exist_ok=True); S={a:sheet(k) for a,k in CLIPS.items()}
    if "--score" in sys.argv:
        A=json.loads(Path(sys.argv[sys.argv.index("--score")+1]).read_text()); T={}
        for who,ans in A.items():
            for a in ans:
                if a["clip"] not in CLIPS: continue
                c,d=S[a["clip"]]; f=lambda K:score(d["ref"],[dict(t=c[i]["t"],midi=c[i]["midi"]) for i in K],span=d["span"])["note"]; D={n["id"] for n in c if n["draft"]}; ok=set(np.flatnonzero(judge.label([(n["t"]*judge.FPS,n["midi"]-judge.LOW) for n in c],d["ref"])))
                dr,ad={x for x in a["drop"] if x in D},{x for x in a["add"] if 0<=x<len(c)}-D; K=(D-dr)|ad; T.setdefault(who,[]).append((a["clip"],f(D)["f"],f(K)["f"],len(dr-ok),len(dr&ok),len(ad&ok),len(ad-ok)))
        for who,r in T.items():
            print("%-8s"%who," ".join("%s %.3f>%.3f(d%d/%d a%d/%d)"%x for x in sorted(r)),"\n         mean %.3f > %.3f"%tuple(np.mean([x[1:3] for x in r],0))," drops right/wrong %d/%d, adds right/wrong %d/%d"%tuple(np.sum([x[3:] for x in r],0)))
    else:
        for a,(c,d) in S.items():
            t=text(c); (out/f"{a}.txt").write_text(t); L=judge.label([(n["t"]*judge.FPS,n["midi"]-judge.LOW) for n in c],d["ref"]); f=score(d["ref"],[n for n in c if n["draft"]],span=d["span"])["note"]; o=score(d["ref"],[n for n,l in zip(c,L) if l],span=d["span"])["note"]
            print(a,CLIPS[a],len(c),"candidates",len(t),"chars, draft p/r/f",f["p"],f["r"],f["f"]," perfect choice",o["f"])
