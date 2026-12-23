"""Does the neck finder find the neck? Old and new choice drawn on the frame they come from -> data/necks/find.jpg   python exp_find.py ID..."""
import sys,time,json,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import watch,neck,views; from video_tabs.notes import DATA
def one(k):
    cv2.setNumThreads(1); f=DATA/f"necks/find_{k}.npz"; F=watch.frames(DATA/f"reels/{k}.mp4"); y0,y1,x0,x1=watch.picture_box(F); F,_=watch.brighten(F[:,y0:y1,x0:x1]); idx=views.cameras(F)[0]; F=F[idx]
    h=DATA/f"necks/hands_{k}.json"
    if h.exists(): H=json.loads(h.read_text())
    else: H=watch.hands(F); h.write_text(json.dumps(H))
    sc=min(1,900/max(F.shape[1:3])); G=np.stack([cv2.cvtColor(cv2.resize(x,None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA),cv2.COLOR_BGR2GRAY) for x in F]); T=[[neck.tips(q)*sc for q in x["hands"] if len(neck.tips(q))>=3] for x in H]; o=[]; s=k
    for nm,fn in (("old",neck.reference),("new",neck.reference2)):
        t=time.time()
        try: i,r=fn(G,T)
        except Exception as e: s+=f" | {nm} failed {e!r}"; continue
        q=neck.fretlike(G[i],r); im=cv2.cvtColor(G[i],cv2.COLOR_GRAY2BGR); _,c,a,hw,sh,b=r; u=np.array([np.cos(a),np.sin(a)]); n=np.array([-u[1],u[0]])
        for z in b: cv2.line(im,tuple((c+u*z-n*hw).astype(int).tolist()),tuple((c+u*z+n*hw).astype(int).tolist()),(0,255,255),1)
        cv2.putText(im,f"{k} {nm} {q:.2f}",(5,20),0,.6,(0,255,0),2); o.append(cv2.resize(im,(int(im.shape[1]*420/im.shape[0]),420))); s+=f" | {nm} {q:.2f} frame {i} {time.time()-t:.0f} s"+(f" {neck.reference2.last}" if nm=="new" else "")
    return s,np.hstack(o) if o else None
if __name__=="__main__":
    with ProcessPoolExecutor(3) as ex: R=list(ex.map(one,sys.argv[1:]))
    for s,_ in R: print(s)
    P=[p for _,p in R if p is not None]; w=max(p.shape[1] for p in P); cv2.imwrite(str(DATA/"necks/find.jpg"),np.vstack([cv2.copyMakeBorder(p,0,4,0,w-p.shape[1],cv2.BORDER_CONSTANT) for p in P]))
