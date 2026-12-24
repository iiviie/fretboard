"""Are the signs right (slide, hammer-on, pull-off, bend)? Licks of IDMT-SMT-Guitar dataset2, labelled note by note, as the whole ear hears them (judge/bend_heard.pkl, from exp_bend.py hear). For testing only.
python exp_how.py"""
import pickle,collections,numpy as np; from exp_bend import files; from video_tabs.notes import *; import soundfile as sf; from video_tabs import bend
R=pickle.load(open(DATA/"judge/bend_heard.pkl","rb"))
def rows():
    for k,w,ev in files():
        if k not in R: continue
        T=[dict(note(float(e["onsetSec"]),float(e["offsetSec"]),6-int(e["stringNumber"]),int(e["fretNumber"])),style=e["expressionStyle"],exc=e["excitationStyle"],name=k) for e in ev if e["expressionStyle"]!="DN"]; y,sr=sf.read(w,dtype="float32",always_2d=True); E=bend.find(R[k],y.mean(1),sr); yield k,T,E
if __name__=="__main__":
    C=collections.Counter(); sl=[0]*4; other=collections.Counter(); X=collections.Counter(); n=0; ex=[]
    for k,T,E in rows():
        n+=1; M=match(T,E,tol=.08); hit={j for _,j in M}
        for i,j in M: C[T[i]["style"],E[j].get("how")]+=1
        for j,e in enumerate(E):
            if j not in hit: X[e.get("how")]+=1
        Z=[t for t in T if t["style"]=="SL"]; W=[e for e in E if e.get("how")=="slide"]; on=lambda t,e,a=.05,b=.1: t["t"]-a<=e["t"]<=t["off"]+b       # a labelled slide is one long note: ours is written where it arrives
        sl[0]+=len(W); sl[1]+=sum(any(on(t,e) for t in Z) for e in W); sl[2]+=sum(any(on(t,e) for e in W) for t in Z); sl[3]+=len(Z)
        for e in W:
            if not any(on(t,e) for t in Z): q=[t["style"] for t in T if on(t,e)]; other[q[-1] if q else "nothing"]+=1
        ex+= [(k,round(T[i]["t"],2),T[i]["style"],E[j]["how"]) for i,j in M if E[j]["how"]=="slide" and T[i]["style"]!="SL"]
    H=("pick","slide","hammer","pull","bend"); print("signs on arrivals: %d slides written, %d while a labelled slide sounds; %d of %d labelled slides carry one"%(sl[0],sl[1],sl[2],sl[3])); print("of our slides elsewhere, what was sounding:",dict(other)); print(n,"licks"); print("%-14s"%"labelled"," ".join("%7s"%h for h in H))
    for s in sorted({a for a,_ in C}): print("%-14s"%s," ".join("%7d"%C[s,h] for h in H))
    print("%-14s"%"no such note"," ".join("%7d"%X[h] for h in H)); print(ex[:12])
