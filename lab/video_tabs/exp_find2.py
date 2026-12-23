"""Does the board net find the necks the old search missed? The chosen view of each reel -> data/necks/find2.jpg   python exp_find2.py WEIGHTS [ID_CAMERA...]"""
import sys,time,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ThreadPoolExecutor
from video_tabs import watch,neck,views,find,boardnet as bn; from video_tabs.notes import DATA
LOST="CmB4SANDlWq_0 DgtqRC5hiYq_0 Df2trDEg97J_0 DYSEAanvGpG_0 DeJ1r8Tvmj1_0 DNYJl5qT-cq_1 DOV48SQkXrw_0 DQOpQXTCLn__0 DTqidwZDqHC_0 DXHyEj0k0eV_0 DaKEvuGzKj0_0".split(); C=DATA/"necks/views"; C.mkdir(exist_ok=True)
def frames(key):
    """24 frames of that camera, kept for the next try"""
    f=C/f"{key}.npy"
    if not f.exists():
        k,c=key.rsplit("_",1); F=watch.frames(DATA/f"reels/{k}.mp4"); y0,y1,x0,x1=watch.picture_box(F); F=F[:,y0:y1,x0:x1]; idx=views.cameras(watch.brighten(F)[0])[int(c)]; np.save(f,F[idx][np.linspace(0,len(idx)-1,24).astype(int)])
    return np.load(f)
if __name__=="__main__":
    K=sys.argv[2:] or LOST; net=bn.load(sys.argv[1]); o=[]
    with ThreadPoolExecutor(2) as ex: V=list(ex.map(frames,K))
    for k,F in zip(K,V):
        t=time.time(); B=find.boards(F,16,net); sc=min(1,900/max(F.shape[1:3])); size=np.hypot(*F.shape[1:3]); r=find.reference(F,sc,16,net); s=f"{k}: neck in {len(B)} of 16 frames"
        if r is None: im=F[8].copy(); q=0.
        else:
            i=r[0]; b=dict(B)[i]; im=bn.drawn(F[i],b); q=neck.fretlike(cv2.cvtColor(cv2.resize(F[i],None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA),cv2.COLOR_BGR2GRAY),r[1]); l=find.line(b,F.shape[1:3]); s+=f", {sum(find.alike(l,find.line(z,F.shape[1:3]),size)>.4 for _,z in B if find.line(z,F.shape[1:3]) is not None)} agree, fret law {q:.2f}"
        print(s,"%.0f s"%(time.time()-t),flush=True); im=cv2.resize(im,(int(im.shape[1]*520/im.shape[0]),520)); cv2.putText(im,f"{k} {len(B)}/16 {q:.2f}",(5,16),0,.45,(0,255,255),1,cv2.LINE_AA); o.append(im)
    rows=[]; row=[]; w=0
    for im in o:
        if w+im.shape[1]>1900 and row: rows.append(np.hstack(row)); row=[]; w=0
        row.append(im); w+=im.shape[1]
    rows.append(np.hstack(row)); W=max(r.shape[1] for r in rows); cv2.imwrite(str(DATA/"necks/find2.jpg"),np.vstack([cv2.copyMakeBorder(r,0,4,0,W-r.shape[1],cv2.BORDER_CONSTANT) for r in rows]),[1,85])
