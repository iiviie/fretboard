"""The second evidence sheet: the pipeline does the musicianship first. It finds the pulse and the length of the riff, then lays the clip out
bar under bar, so that repeats stand in columns.   python bars.py OUTDIR"""
import sys,numpy as np
from pathlib import Path
from handover import CLIPS,sheet,name,judge
def pulse(t,w,lo=.095,hi=.27):
    """step and phase that the sure attacks agree on; a finer step must earn its keep"""
    S=np.exp(np.linspace(np.log(lo),np.log(hi),9000)); z=np.exp(2j*np.pi*t[None]/S[:,None])@w/w.sum(); q=np.abs(z)-.10*np.log(hi/S); 
    k=int(q.argmax()); return S[k],float(np.angle(z[k])/2/np.pi*S[k]),float(np.abs(z[k]))
def lay(c):
    t=np.array([n["t"] for n in c]); w=np.clip(np.array([n["conf"] for n in c])-.3,.0,1)+1e-6; st,ph,q=pulse(t,w); n=np.rint((t-ph)/st).astype(int); n-=n.min(); N=n.max()+1
    M=np.zeros((N,128)); 
    for i,x in enumerate(c): M[n[i],x["midi"]]=max(M[n[i],x["midi"]],x["conf"])
    X=np.concatenate([M,np.zeros((40,128))]); best=(-1,16)
    for k in (6,8,12,16,24,32):
        if N<2*k: continue
        a,b=M[:-k],M[k:]; s=(a*b).sum()/np.sqrt((a*a).sum()*(b*b).sum()+1e-9); s+=.02*np.log2(k/8)-(0.03 if k in(6,12,24) else 0)
        if s>best[0]: best=(s,k)
    k=best[1]; B=max(range(k),key=lambda o:sum(M[i].max() for i in range(o,N,k)) if True else 0); return st,ph,q,n,k,best[0]
def text(c):
    st,ph,q,n,k,s=lay(c); o=[f"step {st:.3f} s (agreement {q:.2f}); {k} steps per row, rows repeat each other by {s:.2f}"]; R=[]
    for i,x in enumerate(c): x["step"]=int(n[i])
    for r in range(0,n.max()+1,k):
        row=[]; 
        for j in range(k):
            z=[x for x in c if x["step"]==r+j]
            if z: row.append(f"{j+1}: "+" + ".join(f"{name(x['midi'])}{'*' if x['draft'] else ''} {int(100*x['conf'])}{'r' if x['rang']>60 else ''} #{x['id']}" for x in z))
        if row: o.append(f"row {r//k+1} ({r*st+ph if False else min(x['t'] for x in c if r<=x['step']<r+k):.1f} s) | "+" | ".join(row))
    return "\n".join(o)
if __name__=="__main__":
    out=Path(sys.argv[1]); out.mkdir(parents=True,exist_ok=True)
    for a,k in CLIPS.items():
        c,d=sheet(k); T=text(c); (out/f"{a}.txt").write_text(T); print(a,len(c),len(T),"chars |",T.split("\n")[0])
