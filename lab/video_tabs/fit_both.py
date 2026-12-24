"""The numbering's weights, learned on two worlds at once: the reel necks (frets read by AI agents) and GuiFiR's val clips (corners by its authors), with an eye that saw neither.
python fit_both.py REELVOTES LESSONVOTES [-f]     votes: data/judge/board_votes_<R>.pkl, data/guifir/<clip>.votes_<L>.pkl. Left out: a neck, a song."""
import os,sys,json,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import numpy as np; from scipy.optimize import minimize; from concurrent.futures import ProcessPoolExecutor
from video_tabs import number,count; from video_tabs.notes import DATA; from exp_count import off as neck_off; import guifir_tab as g; from guifir import labels,rulers,song
N=("marks","any","ladder","ends","cost","known","wood"); T=json.loads((DATA/"necks/truth.json").read_text())
def lesson(a):
    k,tag=a; L=labels("val")[k]; U=rulers("val")[k]; ns=[dict(x) for x in pickle.load(open(g.D/f"{k}.hear.pkl","rb"))[0][1]]; n,seen,_,box=pickle.load(open(g.D/f"{k}.look.pkl","rb")); idx,d=seen[0]; d["eye"]=pickle.load(open(g.D/f"{k}.votes_{tag}.pkl","rb"))[0]; at={int(f):i for i,f in enumerate(idx)}
    from video_tabs import watch; o=[dict(x,t=at[int(x["t"]*watch.FPS)]/watch.FPS) for x in ns if int(x["t"]*watch.FPS) in at]; R=number.features(d,o,d["sharp"]); return k,[({n:float(f[n]) for n in N},f["law"],g.off(L,U,idx,d,f["law"],box)) for f in R],d["eye"]
def rows(rv,lv):
    B=pickle.load(open(DATA/f"judge/board_votes_{rv}.pkl","rb")); F=pickle.load(open(DATA/"judge/number_d14.pkl","rb")); X,Y,K,G=[],[],[],[]
    for k,f in F.items():
        if isinstance(f,str) or not f or not T.get(k,{}).get("frets") or max(q["ladder"] for q in f)<number.NECK: continue
        X.append([[*[float(q[n]) for n in N],number.eye_off(q["law"],B.get(k))] for q in f]); Y.append([abs(a)<.7 and b<.9 for a,b in (neck_off(q["law"],k,T[k]["frets"]) for q in f)]); K.append(k); G.append("reel "+k)
    c=DATA/f"judge/number_val_{lv}.pkl"
    if not c.exists() or "-f" in sys.argv:
        with ProcessPoolExecutor(3) as ex: pickle.dump(list(ex.map(lesson,[(k,lv) for k in labels("val")])),open(c,"wb"))
    for k,f,v in pickle.load(open(c,"rb")): X.append([[*[q[n] for n in N],number.eye_off(p,v)] for q,p,_ in f]); Y.append([e is not None and abs(e)<.5 for *_,e in f]); K.append(k); G.append("song "+song(k))
    s=np.array([1,1,1,1,-1,1,-1,-1]); return [np.array(x)*s for x in X],[np.array(y) for y in Y],K,G
def fit(X,Y,J,w0,l2=.15,balance=None):
    def loss(w):
        e=l2*(((w-w0)/(w0+1))**2).sum()
        for i in J:
            if not Y[i].any(): continue
            z=X[i]@w; m=z.max(); e+=(balance[i] if balance is not None else 1)*(np.log(np.exp(z-m).sum())-np.log(np.exp(z[Y[i]]-m).sum()))
        return e
    return minimize(loss,w0,bounds=[(0,None)]*len(w0),method="L-BFGS-B").x
if __name__=="__main__":
    X,Y,K,G=rows(*sys.argv[1:3]); reel=np.array([g_.startswith("reel") for g_ in G]); w0=np.array([*[number.W[n] for n in N],number.W["eye"]])*number.SCALE; I=np.arange(len(K)); gs=sorted(set(G)); part={h:i%8 for i,h in enumerate(np.random.default_rng(0).permutation(gs))}
    print(int(reel.sum()),"reel necks,",int((~reel).sum()),"lesson clips; right one among the candidates on",sum(y.any() for y in Y[:int(reel.sum())]),"and",sum(y.any() for y in Y[int(reel.sum()):]))
    def report(name,W):
        R=[]
        for i in I: z=X[i]@W(i); p=np.exp(z-z.max()); p/=p.sum(); j=int(p.argmax()); R.append((bool(Y[i][j]),float(p[j])))
        for nm,m in (("reels",reel),("lessons",~reel)): q=[R[i] for i in I[m]]; print("%-34s %-8s right %d of %d | sure>.9: %d of %d, sure>.95: %d of %d | wrong %s"%(name,nm,sum(a for a,_ in q),len(q),sum(a for a,p in q if p>.9),sum(p>.9 for _,p in q),sum(a for a,p in q if p>.95),sum(p>.95 for _,p in q),[(K[i][:20],round(R[i][1],2)) for i in I[m] if not R[i][0]][:8]))
    report("weights in use",lambda i:w0)
    for nm,J_ in (("left out, both worlds",I),("left out, reels only",I[reel]),("left out, lessons only",I[~reel])):
        F={r:fit(X,Y,[i for i in J_ if part[G[i]]!=r],w0) for r in range(8)}; report(nm,lambda i:F[part[G[i]]])
    w=fit(X,Y,I,w0); print("weights",dict(zip([*N,"eye"],np.round(w/number.SCALE,2).tolist())))
