"""The labelled frames of GuiFiR-Vid's training clips for train_guifir.py -> data/guifir_pack.pkl, and val with its true places to choose weights by.   python guifir_pack.py [FRAMES] [all]
Songs that are also in val or test are left out (21 of the 32 test songs have clips in train: the same guitar before the same camera), unless "all" is said: then the weights are for use, not for claims.
A frame is kept only if the clip's board fits it: the camera may have moved."""
import sys; from guifir_auto import *
def song(k): return k.rsplit("_",1)[0]
def choose(R,L):
    """{clip: counts from the capo?}: clips whose wires, ends and tab agree; with a capo the whole song must speak for one way of counting"""
    O={}; S={}
    for k,o in R.items():
        if "H0" not in o: continue
        c=[c for c in(False,True) if c in o and good(o[c])]
        if len(c)==1: O[k]=c[0]
        elif len(c)==2: a=sorted(c,key=lambda c:o[c]["tab"][0]); O[k]=a[0] if o[a[1]]["tab"][0]-o[a[0]]["tab"][0]>.15 or o[False]["shift"]==o[True]["shift"] else None
        if L[k][0]["capo"] and O.get(k) is not None: S.setdefault(song(k),[]).append(O[k])
    return {k:c for k,c in O.items() if c is not None and (song(k) not in S or np.mean(np.array(S[song(k)])==c)>.75)}
if __name__=="__main__":
    many=int(sys.argv[1]) if len(sys.argv)>1 else 10; other=set() if "all" in sys.argv else {song(k) for p in("val","test") for k in labels(p)}; R=pickle.load(open(DATA/"guifir_auto.pkl","rb")); L=labels("train"); C=choose(R,L); n=len(C); C={k:c for k,c in C.items() if song(k) not in other}; print(n,"labelled;",end=" "); print(len(R),"clips looked at,",len(C),"taken, of",len({song(k) for k in C}),"songs; with a capo",sum(bool(L[k][0]["capo"]) for k in C)); P=[]
    for i,(k,c) in enumerate(sorted(C.items())):
        o=R[k]; b=board_of(o,c); Q=L[k]; I=np.unique(np.linspace(0,len(Q)-1,min(many,len(Q))).astype(int)); F=[]
        for q,f in frames(k,[Q[i] for i in I]): f=cv2.resize(f,(1280,int(round(1280*f.shape[0]/f.shape[1])))) if f.shape[1]!=1280 else f; F.append((q,f,flat(cv2.cvtColor(f,cv2.COLOR_BGR2GRAY),b.H)))
        e=lines([z for *_,z in F]); on=(COL>10)&(COL<430)
        for q,f,z in F:
            r=np.corrcoef(lines([z])[on],e[on])[0,1]
            if r<.5: continue
            g=cv2.resize(f,(960,int(round(960*f.shape[0]/f.shape[1]))),interpolation=cv2.INTER_AREA); s=960/1280; P.append(dict(jpg=cv2.imencode(".jpg",g,[1,88])[1],H=np.diag([s,s,1])@b.H,last=int(o[c]["last"]),clip=k,capo=q["capo"],hand=q.get("hand")))
    val=[]; U=rulers("val"); LV=labels("val")
    for k,Q in LV.items():
        for q,f in frames(k,[Q[i] for i in np.unique(np.linspace(0,len(Q)-1,8).astype(int))]):
            s=960/f.shape[1]; n=np.arange(1,U[k][0]); val.append(dict(jpg=cv2.imencode(".jpg",cv2.resize(f,(960,int(round(960*f.shape[0]/f.shape[1]))),interpolation=cv2.INTER_AREA),[1,88])[1],n=n,p=place(q,43.,U[k][1],U[k][0])(n,.5)*s,clip=k))
    pickle.dump(dict(train=P,val=val),open(DATA/"guifir_pack.pkl","wb")); import os; print(len(P),"frames to learn from,",len(val),"of val; %.0f MB"%(os.path.getsize(DATA/"guifir_pack.pkl")/1e6)); print("last fret",{l:sum(p["last"]==l for p in P) for l in range(18,23)})
