"""The labelled frames of GuiFiR-Vid's training clips for train_guifir.py -> data/guifir_pack.pkl, and val with its true places to choose weights by.   python guifir_pack.py [FRAMES] [all] [second]
Songs that are also in val or test are left out unless "all" is said. That does not leave out guitars and cameras: channels are told apart by guifir.series and left out in train_guifir.py --leave.
A frame is kept only if the clip's board fits it: the camera may have moved. Where exactly a board ends is not known well: nothing is taught past fret 18."""
import sys; from guifir_auto import *; from guifir import song,series
if __name__=="__main__":
    many=int(sys.argv[1]) if len(sys.argv)>1 else 10; other=set() if "all" in sys.argv else {song(k) for p in("val","test") for k in labels(p)}; R=pickle.load(open(DATA/("guifir_auto3.pkl" if "second" in sys.argv else "guifir_auto2.pkl"),"rb")); L=labels("train"); O=decide(R); C={k for k,d in O.items() if d["ok"] and song(k) not in other}; print(len(R),"clips looked at,",len(C),"taken, of",len({song(k) for k in C}),"songs"); P=[]; sheet=[]
    for i,k in enumerate(sorted(C)):
        o=R[k]; b=board_of(o,O[k]); Q=L[k]; I=np.unique(np.linspace(0,len(Q)-1,min(many,len(Q))).astype(int)); F=[]
        for q,f in frames(k,[Q[i] for i in I]): f=cv2.resize(f,(1280,int(round(1280*f.shape[0]/f.shape[1])))) if f.shape[1]!=1280 else f; F.append((q,f,flat(cv2.cvtColor(f,cv2.COLOR_BGR2GRAY),b.H)))
        e=lines([z for *_,z in F]); a_=astray(e); top,low=(astray(lines([z for *_,z in F],r)) for r in (slice(0,8),slice(16,24))); nut=float(COL[(COL>-45)&(COL<45)][np.argmax(np.median(np.stack([z for *_,z in F]),0).mean(0)[(COL>-45)&(COL<45)])])
        q=lambda r:np.median(np.stack([z for *_,z in F]),0)[r].mean(0); up,dn=(float(COL[(COL>-45)&(COL<45)][np.argmax(q(r)[(COL>-45)&(COL<45)])]) for r in (slice(0,8),slice(16,24)))
        if "why" in sys.argv: print("  %-22s astray %.2f above %.2f below %.2f nut %+.0f above %+.0f below %+.0f mm"%(k,a_,top,low,nut,up,dn))
        if a_>.15 or max(top,low)>.17 or abs(nut)>13: print("  left out, lines astray %.2f, above %.2f, below %.2f, brightest line near the nut at %+.0f mm: %s"%(a_,top,low,nut,k)); continue
        sheet.append((k,np.median(np.stack([z for *_,z in F]),0))); on=(COL>10)&(COL<430)
        for q,f,z in F:
            r=np.corrcoef(lines([z])[on],e[on])[0,1]
            if r<.5: continue
            g=cv2.resize(f,(960,int(round(960*f.shape[0]/f.shape[1]))),interpolation=cv2.INTER_AREA); s=960/1280; P.append(dict(jpg=cv2.imencode(".jpg",g,[1,88])[1],H=np.diag([s,s,1])@b.H,last=min(18,int(O[k]["last"])),clip=k,series=series(k),capo=q["capo"]))
    val=[]; U=rulers("val"); LV=labels("val")
    for k,Q in LV.items():
        for q,f in frames(k,[Q[i] for i in np.unique(np.linspace(0,len(Q)-1,8).astype(int))]):
            s=960/f.shape[1]; n=np.arange(1,U[k][0]); val.append(dict(jpg=cv2.imencode(".jpg",cv2.resize(f,(960,int(round(960*f.shape[0]/f.shape[1]))),interpolation=cv2.INTER_AREA),[1,88])[1],n=n,p=place(q,43.,U[k][1],U[k][0])(n,.5)*s,clip=k,series=series(k)))
    for j in range(0,len(sheet),40):                                            # every accepted clip straightened by its label, to be looked at: the nut must stand at 0
        O=[]
        for k,z in sheet[j:j+40]:
            g=cv2.cvtColor(np.clip(z,0,255).astype("uint8"),cv2.COLOR_GRAY2BGR); g=cv2.resize(g,(1300,48)); r=np.full((16,1300,3),255,"uint8")
            for n in range(0,19): x=int((bn.place(n)+130)*2); cv2.line(r,(x,0),(x,7),(0,0,255),2); cv2.putText(r,str(n),(x+3,13),0,.35,(0,0,255),1)
            cv2.putText(r,k,(2,13),0,.35,(0,0,0),1); O+=[g,r]
        cv2.imwrite(str(DATA/f"judge/guifir_sheet_{j//40}.png"),np.vstack(O))
    pickle.dump(dict(train=P,val=val),open(DATA/("guifir_pack2.pkl" if "second" in sys.argv else "guifir_pack.pkl"),"wb")); import os; print(len(P),"frames to learn from,",len(val),"of val; %.0f MB"%(os.path.getsize(DATA/("guifir_pack2.pkl" if "second" in sys.argv else "guifir_pack.pkl"))/1e6)); print("last fret",{l:sum(p["last"]==l for p in P) for l in range(18,23)})
