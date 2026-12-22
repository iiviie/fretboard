"""Consensus: a riff that comes back is several recordings of the same notes. Weigh each candidate by how it fares in the other passes, and
by whether it falls on the rhythm's grid. No training, four numbers.   python exp_echo.py"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,itertools,pickle,numpy as np
from concurrent.futures import ProcessPoolExecutor
from evaluate import group,DEV,TEST; from video_tabs import judge; from video_tabs.notes import *; from exp_three import KS
from scipy.ndimage import gaussian_filter1d,maximum_filter1d
FPS=judge.FPS; lo=lambda x:np.log((x+.03)/(1.03-x))
def own(p,w): return w[0]*np.maximum(p["onset"],p["soft"]).astype("float32")+w[1]*p["bo"].astype("float32")+w[2]*np.minimum(1,1.6*p["go"].astype("float32")),w[0]*p["note"].astype("float32")+w[1]*p["bn"]+w[2]*p["gn"]
def cands(O,N,floor=.12,gap=.06,rings=.2):
    O=gaussian_filter1d(O,.6,axis=0); M=maximum_filter1d(O,2*int(gap*FPS)+1,axis=0); T,P=np.nonzero((O>=floor)&(O>=M)); return O,[(t,m) for t,m in zip(T,P) if N[t:t+6,m].max(initial=0)>=rings]
def grid(C,s,half=2.5):
    """how well each candidate sits on the local pulse: the best step between .09 and .36 s, by phase agreement of the sure notes around it"""
    t=np.array([c[0] for c in C])/FPS; g=np.zeros(len(C)); W=np.clip(s-.3,0,1); st=np.exp(np.linspace(np.log(.09),np.log(.36),90))
    for i in range(len(C)):
        q=(np.abs(t-t[i])<half)&(np.abs(t-t[i])>.03); 
        if W[q].sum()<2: continue
        d=t[q]-t[i]; z=(W[q][:,None]*np.exp(-np.abs(d)/1.2)[:,None]); v=(z*np.cos(2*np.pi*d[:,None]/st)).sum(0)/z.sum()-.12*np.log(.36/st)  # fine grids fit anything
        g[i]=v.max()
    return g
def prep(k):
    d=pickle.load(open(DATA/f"judge/three_{k}.pkl","rb")); o={}
    for w in ((.34,.33,.33),(.5,.25,.25),(.4,.2,.4)):
        O,N=own(d["p"],w); S,C=cands(O,N); s=np.array([S[c] for c in C]); E=judge.echoes(S,C,k=6); o[w]=(C,s,E,grid(C,s))
    return k,(o,d["ref"],d["span"])
def f(a):
    k,(o,r,sp),P=a; res=[]
    for w,ke,c0,kg,bar in P:
        C,s,E,g=o[w]; z=lo(s)+ke*np.clip((E[:,0]-.55)/.35,0,1)*(lo(np.minimum(1,E[:,1]*1.0))-lo(c0))+kg*(g-.35); K=judge.select(C,1/(1+np.exp(-z)),bar,.06); res.append(score(r,[dict(t=C[i][0]/FPS,midi=C[i][1]+judge.LOW) for i in K],span=sp)["note"])
    return k,res
if __name__=="__main__":
    K=KS; 
    with ProcessPoolExecutor(5) as ex:
        D=dict(ex.map(prep,K)); P=[(w,ke,c0,kg,b) for w in ((.34,.33,.33),(.5,.25,.25),(.4,.2,.4)) for ke in (0,.3,.6,1.) for c0 in (.25,.4) for kg in (0,.5,1.,2.) for b in (.3,.38,.46,.54,.62)]; R=dict(ex.map(f,[(k,D[k],P) for k in K]))
    val=lambda j,S:np.mean([np.mean([R[k][j]["f"] for k in S if group(k)==g]) for g in dict.fromkeys(map(group,S))]); dv=[k for k in K if k in DEV]; rs=[k for k in K if k not in DEV]; G=list(dict.fromkeys(map(group,K)))
    def show(t,I):
        j=max(I,key=lambda j:val(j,dv)); print("%-8s"%t,P[j],"dev %.3f rest %.3f |"%(val(j,dv),val(j,rs))," ".join("%s %.2f/%.2f=%.3f"%(g,*[np.mean([R[k][j][z] for k in K if group(k)==g]) for z in "prf"]) for g in G))
    I=range(len(P)); show("plain",[j for j in I if P[j][1]==0==P[j][3]]); show("echo",[j for j in I if P[j][3]==0]); show("grid",[j for j in I if P[j][1]==0]); show("both",I)
    for ke in (0,.3,.6,1.): print("ke",ke," ".join("kg%s dev %.3f/rest %.3f"%(kg,*max((val(j,dv),val(j,rs)) for j in I if P[j][1]==ke and P[j][3]==kg)) for kg in (0,.5,1.,2.)))
