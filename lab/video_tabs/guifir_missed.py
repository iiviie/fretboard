"""Which labelled notes of GuiFiR's val clips are not heard, and were they among the candidates?   python guifir_missed.py"""
import pickle,json,numpy as np; from collections import Counter
from guifir import labels,song,TUNED; from guifir_tab import truth,D; from video_tabs.notes import *
L=labels("val"); C=Counter(); A=[]; tot=Counter()
for k,Q in L.items():
    if song(k) in TUNED: continue
    T=truth(Q,song(k)); g=pickle.load(open(D/f"{k}.hear.pkl","rb"))[0]; E=g[1]; hit={i for i,_ in match(T,E,tol=.1)}
    for i,t in enumerate(T):
        n=sum(abs(u["t"]-t["t"])<.02 for u in T); role=("alone" if n==1 else "top" if t["midi"]==max(u["midi"] for u in T if abs(u["t"]-t["t"])<.02) else "lowest" if t["midi"]==min(u["midi"] for u in T if abs(u["t"]-t["t"])<.02) else "inner"); tot[role]+=1
        ring=any(0<t["t"]-u["t"]<1.2 and u["midi"]==t["midi"] for u in T); octv=any(abs(u["t"]-t["t"])<.02 and (t["midi"]-u["midi"]) in(12,19,24) for u in T)
        if i in hit: continue
        near=[(round(e["t"]-t["t"],2),e["midi"]-t["midi"],round(e["conf"],2)) for e in E if abs(e["t"]-t["t"])<.25 and abs(e["midi"]-t["midi"]) in(0,1,12,2)]; same=[x for x in near if x[1]==0]; C[role]+=1; C["same pitch rang on"]+=ring; C["octave or fifth of a note below"]+=octv; C["heard, but .10-.25 s off"]+=bool(same); C["string "+"eBGDAE"[t["string"]]]+=1; A.append((k,round(t["t"],2),t["midi"],"eBGDAE"[t["string"]]+str(t["fret"]),role,near[:3]))
print("missed",len(A),dict(C)); print("missed share by role",{r:round(C[r]/tot[r],2) for r in tot}, dict(tot)); print("by clip",Counter(a[0] for a in A).most_common(12))
for a in A[::3][:34]: print(*a)
