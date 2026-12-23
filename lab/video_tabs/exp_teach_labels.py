"""Strings from the picture alone.   python exp_teach_labels.py film | reels
film: the four filmed clips against Astra's strings: how good are such labels, and which can be trusted
reels: labels for every surely numbered reel -> data/teach/labels.json"""
import os,sys,json,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import eye,finger,number,teach,views; from video_tabs.notes import *
from exp_count import off
P=DATA/"teach"; P.mkdir(exist_ok=True); N=DATA/"necks"; FILM=("killshot","reflections","zeher_yt","zeher_ig")
def film(k):
    """(notes with q = chances per string by the picture, reach, seen; the reference; its span)"""
    cv2.setNumThreads(1); d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); d["sharp"]=cv2.imread(str(N/f"film_{k}.sharp.png")); ns=[{**x,"how":x.get("how","pick")} for x in pickle.load(open(DATA/"judge/voiced.pkl","rb"))[k]]; n=len(d["joints"])
    finger.W["voice"]=0.; done,hand,cams=views.fuse([(np.arange(n),d)],n,[[dict(x,voice=None) for x in ns]]); return k,label(ns,hand,teach.seen(d,n)),done[0],load(DATA/f"ref/{k}.json")["notes"],hand,cams
def label(ns,hand,seen):
    Q=teach.ways(ns,eye.seer(hand)); R=teach.reach(ns,hand); i=[min(len(seen)-1,int(x["t"]*10)) for x in ns]
    return [dict(t=x["t"],off=x["off"],midi=x["midi"],conf=x["conf"],how=x["how"],q=[round(float(v),4) for v in q],reach=None if np.isnan(r) else int(r),seen=bool(seen[j])) for x,q,r,j in zip(ns,Q,R,i)]
def neck(k,F,T):
    """the numbering to trust: the true one where people read it, else the program's own if it is sure. (law's features, how we know) or None"""
    f,t=F.get(k),T.get(k,{})
    if isinstance(f,str) or not f or t.get("neck") is False: return None
    q=sorted(f,key=number.total)
    if t.get("frets"):
        ok=[x for x in q if x["ladder"]>=number.NECK and (lambda a,b:abs(a)<.7 and b<.9)(*off(x["law"],k,t["frets"]))]; return (ok[0],"true") if ok else None
    return (q[0],"sure") if q[0]["ladder"]>=number.NECK and number.chances([number.total(x) for x in q])[0]>=number.SURE else None
def reel(k):
    cv2.setNumThreads(1); F=pickle.load(open(DATA/"judge/number_f.pkl","rb")); T=json.loads((N/"truth.json").read_text()); n,seen,_=pickle.load(open(DATA/f"seen/{k}.pkl","rb")); hand=np.full((n,2),np.nan); ok=np.zeros(n,bool); how=[]
    for c,(idx,d) in enumerate(seen):
        g=neck(f"{k}_{c}",F,T)
        if not g: continue
        h=eye.hand_at(d,g[0]["law"]); hand[idx]=h[:len(idx)]; ok[idx]=teach.seen(d,len(idx)); how.append(g[1])
    f=DATA/f"heard5/{k}.json"
    if not how or not f.exists(): return k,None
    p=json.loads(f.read_text())["parts"]; return k,dict(how=how,parts=[dict(guitar=q["guitar"],expect=q["expect"],bill=round(float(eye.bill([dict(x,voice=None) for x in q["notes"]],eye.seer(hand))[0]),3) if q["notes"] else None,notes=label(q["notes"],hand,ok)) for q in p])
def matched(notes,ref):
    return [(notes[j],ref[i]["string"]) for i,j in match(ref,notes)]
if __name__=="__main__":
    if sys.argv[1]=="film":
        with ProcessPoolExecutor(2) as ex: R=list(ex.map(film,FILM))
        pickle.dump(R,open(P/"film_labels.pkl","wb")); A=[]
        for k,l,done,r,hand,cams in R:
            m=matched(l,r); z=[(max(x["q"]),int(np.argmax(x["q"]))==s,x["reach"],x["seen"],x["conf"],x["q"][s]) for x,s in m]; A+=z; d=match(r,done); print("%-12s notes %d matched %d | cheapest way right %.3f, likeliest string right %.3f | sure law %s | hand seen %.2f"%(k,len(l),len(m),np.mean([r[i]["string"]==done[j]["string"] for i,j in d]),np.mean([x[1] for x in z]),[c.get("chance") for c in cams],np.mean([x[3] for x in z])))
        A=np.array([(a,b,-1 if c is None else c,d,e,f) for a,b,c,d,e,f in A],float); print("all right %.3f, mean chance claimed %.3f"%(A[:,1].mean(),A[:,0].mean()))
        for a,b in ((0,.5),(.5,.7),(.7,.8),(.8,.9),(.9,.95),(.95,.99),(.99,1.01)): q=(A[:,0]>=a)&(A[:,0]<b); q.any() and print("claimed %.2f-%.2f: %3d notes, right %.3f"%(a,b,q.sum(),A[q,1].mean()))
        for v in (-1,0,1,2,3): q=A[:,2]==v; q.any() and print("strings within reach %d: %3d notes, right %.3f"%(v,q.sum(),A[q,1].mean()))
        for v in (0,1): q=A[:,3]==v; q.any() and print("hand itself seen %d: %3d notes, right %.3f"%(v,q.sum(),A[q,1].mean()))
        for b in (0,.6,.7,.8,.9): q=(A[:,0]>=.9)&(A[:,3]==1)&(A[:,4]>=b); print("claimed .9, seen, belief >= %.1f: %3d notes, right %.3f"%(b,q.sum(),A[q,1].mean()))
    else:
        K=sorted(f.stem for f in (DATA/"seen").glob("*.pkl"))
        with ProcessPoolExecutor(2) as ex: R={k:v for k,v in ex.map(reel,K) if v}
        (P/"labels.json").write_text(json.dumps(R)); tot=0
        for k,v in R.items():
            for p in v["parts"]: z=[x for x in p["notes"] if max(x["q"])>=.9 and x["seen"] and x["reach"]]; tot+=len(z); print(k,v["how"],p["guitar"],"expect",p["expect"],"bill",p["bill"],"notes",len(p["notes"]),"certain",len(z),"strings",np.bincount([int(np.argmax(x["q"])) for x in z],minlength=6))
        print(len(R),"reels,",tot,"labels")
