"""What are the wrong and the missed notes, by situation?  wrong.py MODEL"""
import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import numpy as np,collections
from concurrent.futures import ProcessPoolExecutor
from evaluate import *
from video_tabs import ear
def kind(x,ns):
    near=[z for z in ns if z is not x and abs(z["t"]-x["t"])<.05]; ring=[z for z in ns if z is not x and z["midi"]==x["midi"] and z["t"]<x["t"]-.03 and z["off"]>x["t"]-.06]
    return ("still sounding, " if ring else "")+("with others" if near else "alone")+(" low" if x["midi"]<52 else "")
def f(a):
    k,m=a; y,sr,r,sp=clip(k); n=[x for x in ear.transcribe(y,sr,m) if sp[0]<=x["t"]<=sp[1]]; used=set(); fp=collections.Counter(); fn=collections.Counter(); tot=collections.Counter()
    for q in r:
        c=[(abs(x["t"]-q["t"]),i) for i,x in enumerate(n) if i not in used and x["midi"]==q["midi"] and abs(x["t"]-q["t"])<=.08]; tot[kind(q,r)]+=1
        if c: used.add(min(c)[1])
        else: fn[kind(q,r)]+=1
    for i,x in enumerate(n):
        if i not in used:
            same=[q for q in r if abs(q["t"]-x["t"])<=.08]; o=any((x["midi"]-q["midi"]) in (12,19,24,-12) for q in same); fp[kind(x,n)+(" (octave/fifth)" if o else "")]+=1
    return group(k) if "avivi" not in k else k,tot,fn,fp,len(n)
if __name__=="__main__":
    m=sys.argv[1]; K=[k for k in DEV if not k.endswith("_amp")]+["avivi_g1"]; G={}
    with ProcessPoolExecutor(5) as ex:
        for g,*c in ex.map(f,[(k,m) for k in K]):
            o=G.setdefault(g,[collections.Counter(),collections.Counter(),collections.Counter(),0]); [o[i].update(c[i]) for i in range(3)]; o[3]+=c[3]
    for g,(t,fn,fp,n) in G.items(): print(g,"notes",sum(t.values()),"found",n); print("   missed",{k:f"{v}/{t[k]}" for k,v in fn.most_common(6)}); print("   wrong ",dict(fp.most_common(7)))
