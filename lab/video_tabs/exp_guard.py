"""Which of a language model's edits to believe: guards on the evidence, and agreement between models.   python exp_guard.py answers.json"""
import sys,json,numpy as np
from handover import *
A=json.load(open(sys.argv[1])); S={a:sheet(k) for a,k in CLIPS.items()}
def run(name,adds,drops):
    r=[];n=np.zeros(4,int)
    for a in CLIPS:
        c,d=S[a]; D={x["id"] for x in c if x["draft"]}; ok=set(np.flatnonzero(judge.label([(x["t"]*judge.FPS,x["midi"]-judge.LOW) for x in c],d["ref"]))); ad={i for i in adds(a) if 0<=i<len(c)}-D; dr={i for i in drops(a)}&D; K=(D-dr)|ad
        f=lambda K:score(d["ref"],[dict(t=c[i]["t"],midi=c[i]["midi"]) for i in K],span=d["span"])["note"]["f"]; r.append(f(K)-0); n+=[len(dr-ok),len(dr&ok),len(ad&ok),len(ad-ok)]
    print("%-34s mean %.3f  drops %d/%d adds %d/%d | "%(name,np.mean(r),*n)," ".join("%s %.3f"%(a,x) for a,x in zip(CLIPS,r)))
E_={w:{q["clip"]:q for q in v} for w,v in A.items()}; conf=lambda a,i:S[a][0][i]["conf"] if 0<=i<len(S[a][0]) else 0
run("draft",lambda a:[],lambda a:[])
for w in E_:
    run(w,lambda a:E_[w][a]["add"],lambda a:E_[w][a]["drop"])
    for lo,hi in ((.25,1),(.3,1),(.35,1),(.3,.65)): run(f"  add if >{lo}, drop if <{hi}",lambda a:[i for i in E_[w][a]["add"] if conf(a,i)>lo],lambda a:[i for i in E_[w][a]["drop"] if conf(a,i)<hi])
if "sonnet" in E_ and "opus" in E_:
    run("sonnet and opus agree",lambda a:set(E_["opus"][a]["add"])&set(E_["sonnet"][a]["add"]),lambda a:set(E_["opus"][a]["drop"])&set(E_["sonnet"][a]["drop"])); run("either",lambda a:set(E_["opus"][a]["add"])|set(E_["sonnet"][a]["add"]),lambda a:set(E_["opus"][a]["drop"])|set(E_["sonnet"][a]["drop"]))
