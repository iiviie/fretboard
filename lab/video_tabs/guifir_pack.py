"""The labelled frames of GuiFiR-Vid's training clips for train_guifir.py -> data/guifir_pack.pkl, and val with its true places to choose weights by.   python guifir_pack.py [FRAMES] [all]
Songs that are also in val or test are left out (21 of the 32 test songs have clips in train: the same guitar before the same camera), unless "all" is said: then the weights are for use, not for claims.
A frame is kept only if the clip's board fits it: the camera may have moved. Where exactly a board ends is not known well: nothing is taught past fret 18."""
import sys; from guifir_auto import *
if __name__=="__main__":
    many=int(sys.argv[1]) if len(sys.argv)>1 else 10; other=set() if "all" in sys.argv else {song(k) for p in("val","test") for k in labels(p)}; R=pickle.load(open(DATA/"guifir_auto2.pkl","rb")); L=labels("train"); O=decide(R); C={k for k,d in O.items() if d["ok"] and song(k) not in other}; print(len(R),"clips looked at,",len(C),"taken, of",len({song(k) for k in C}),"songs"); P=[]
    for i,k in enumerate(sorted(C)):
        o=R[k]; b=board_of(o,O[k]); Q=L[k]; I=np.unique(np.linspace(0,len(Q)-1,min(many,len(Q))).astype(int)); F=[]
        for q,f in frames(k,[Q[i] for i in I]): f=cv2.resize(f,(1280,int(round(1280*f.shape[0]/f.shape[1])))) if f.shape[1]!=1280 else f; F.append((q,f,flat(cv2.cvtColor(f,cv2.COLOR_BGR2GRAY),b.H)))
        e=lines([z for *_,z in F]); on=(COL>10)&(COL<430)
        for q,f,z in F:
            r=np.corrcoef(lines([z])[on],e[on])[0,1]
            if r<.5: continue
            g=cv2.resize(f,(960,int(round(960*f.shape[0]/f.shape[1]))),interpolation=cv2.INTER_AREA); s=960/1280; P.append(dict(jpg=cv2.imencode(".jpg",g,[1,88])[1],H=np.diag([s,s,1])@b.H,last=min(18,int(O[k]["last"])),clip=k,capo=q["capo"]))
    val=[]; U=rulers("val"); LV=labels("val")
    for k,Q in LV.items():
        for q,f in frames(k,[Q[i] for i in np.unique(np.linspace(0,len(Q)-1,8).astype(int))]):
            s=960/f.shape[1]; n=np.arange(1,U[k][0]); val.append(dict(jpg=cv2.imencode(".jpg",cv2.resize(f,(960,int(round(960*f.shape[0]/f.shape[1]))),interpolation=cv2.INTER_AREA),[1,88])[1],n=n,p=place(q,43.,U[k][1],U[k][0])(n,.5)*s,clip=k))
    pickle.dump(dict(train=P,val=val),open(DATA/"guifir_pack.pkl","wb")); import os; print(len(P),"frames to learn from,",len(val),"of val; %.0f MB"%(os.path.getsize(DATA/"guifir_pack.pkl")/1e6)); print("last fret",{l:sum(p["last"]==l for p in P) for l in range(18,23)})
