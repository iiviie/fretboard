"""Does the board net's vote help to number necks? As fit_number.py, with one more cue.   python fit_eye.py TAG..."""
import os,sys,json,pickle,numpy as np; from scipy.optimize import minimize
from video_tabs import number,count; from video_tabs.notes import DATA; from exp_count import off
N=("marks","any","ladder","ends","cost","known","wood"); T=json.loads((DATA/"necks/truth.json").read_text()); F=pickle.load(open(DATA/f"judge/{os.environ.get('IN','number_f')}.pkl","rb")); B={}
for t in sys.argv[1:]: B.update(pickle.load(open(DATA/f"judge/board_votes_{t}.pkl","rb")))
def eye(law,V):
    """how far, in frets, the net's frames are from this numbering: each frame's middle error, capped"""
    e=[]
    for _,s,x,q in V:
        n=np.arange(-4,32); X=count.law(law,n); g=np.isfinite(X); o=np.argsort(X[g]); e.append(np.median(q-np.interp(x,X[g][o],n[g][o])))
    return e
def cue(law,V): return float(np.mean([min(abs(v),3.) for v in eye(law,V)])) if V else 1.5
X,Y,K=[],[],[]
for k,f in F.items():
    if isinstance(f,str) or not f or not T.get(k,{}).get("frets") or max(q["ladder"] for q in f)<number.NECK: continue
    ok=np.array([(lambda a,b:abs(a)<.7 and b<.9)(*off(q["law"],k,T[k]["frets"])) for q in f]); X.append(np.array([[*[float(q[n]) for n in N],cue(q["law"],B.get(k,[]))] for q in f])*np.array([1,1,1,1,-1,1,-1,-1])); Y.append(ok); K.append(k)
print(len(K),"necks, right one among the candidates on",sum(y.any() for y in Y)); w0=np.array([*[number.W[n] for n in N],1.5])*2.5
def run(use,name):
    use=np.array(use,float); I=np.arange(len(K))
    def loss(w,J,l2=.15):
        e=l2*(((w-w0)/(w0+1))**2*use).sum()
        for i in J:
            if not Y[i].any(): continue
            z=X[i]@(w*use); m=z.max(); e+=np.log(np.exp(z-m).sum())-np.log(np.exp(z[Y[i]]-m).sum())
        return e
    fit=lambda J:minimize(loss,w0,args=(J,),bounds=[(0,None)]*len(w0),method="L-BFGS-B").x; R={}
    for r in range(8):
        w=fit([i for i in I if i%8!=r])
        for i in I[I%8==r]: z=X[i]@(w*use); p=np.exp(z-z.max()); p/=p.sum(); j=int(p.argmax()); R[i]=(bool(Y[i][j]),float(p[j]))
    print("%-34s right %d of %d | "%(name,sum(o for o,_ in R.values()),len(R))," ".join("sure>%.2f: %d of %d"%(c,sum(o for o,p in R.values() if p>c),sum(p>c for _,p in R.values())) for c in (.8,.9,.95)),"| wrong:",[(K[i][:6],round(R[i][1],2)) for i in I if not R[i][0]]); return fit(I)*use
run([1]*7+[0],"dots, ends, hands, notes"); run([0,0,1,0,0,0,0,1],"our own eye alone (and the ladder)"); w=run([1]*8,"all together"); print("weights",dict(zip([*N,"eye"],np.round(w/2.5,2).tolist())))
