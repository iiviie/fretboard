"""Two people, one song: slide one tab along the other and see how many notes agree. No reference needed; the other offsets say what chance gives.
python pair.py reel_A reel_B ..."""
import sys,json,numpy as np
from video_tabs.notes import DATA,match
def notes(k): return json.loads((DATA/f"tab/{k}/tab.json").read_text())["notes"]
def agree(A,B,o,tol=.08,by=None):
    """F over the stretch both play, A's clock"""
    b=[dict(n,t=n["t"]+o) for n in B]; lo,hi=max(A[0]["t"],b[0]["t"])-.1,min(A[-1]["t"],b[-1]["t"])+.1; a=[n for n in A if lo<=n["t"]<=hi]; b=[n for n in b if lo<=n["t"]<=hi]
    if hi-lo<5 or len(a)<10 or len(b)<10: return 0,0,0
    m=len(match(a,b,tol,by=by)); return 2*m/(len(a)+len(b)),hi-lo,m
if __name__=="__main__":
    for x,y in zip(sys.argv[1::2],sys.argv[2::2]):
        A,B=notes(x),notes(y); ta=np.array([n["t"] for n in A]); tb=np.array([n["t"] for n in B]); pa=np.array([n["midi"] for n in A]); pb=np.array([n["midi"] for n in B]); d=(ta[:,None]-tb[None])[pa[:,None]==pb[None]]; H,e=np.histogram(d,np.arange(d.min()-.1,d.max()+.1,.03)); H=np.convolve(H,[1,1,1],"same"); C=[float(e[i]+.015) for i in np.argsort(-H)[:60]]; R=[]
        for o in C:
            for s in (-.03,0,.03): f,l,m=agree(A,B,o+s); R.append((f,o+s,l,m))
        R.sort(reverse=True); f,o,l,m=R[0]; rest=[r[0] for r in R if abs(r[1]-o)>.3 and r[2]>.5*l]; g=agree(A,B,o,by=lambda r,e:r.get("string")==e.get("string"))[0]
        print("%s | %s: same notes %.2f, same string too %.2f over %.0f s (%d notes), shift %+.2f s; next best shift %.2f, typical %.2f"%(x,y,f,g,l,m,o,max(rest,default=0),np.median(rest) if rest else 0))
