import sys,pickle,time,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import follow, watch,sharp; from video_tabs.notes import DATA
O=DATA/"necks"
def frames(k): F=watch.frames(DATA/f"reels/{k}.mp4"); y0,y1,x0,x1=watch.picture_box(F); return F[:,y0:y1,x0:x1]
def one(k):
    follow.threads(1); t=time.time(); F=frames(k); o=[]
    for c,(idx,d) in enumerate(pickle.load(open(DATA/f"seen/{k}.pkl","rb"))[1]):
        T,V,at,r=sharp.stack(F[idx],d); p=sharp.picture(T,V,d["strip"]); np.savez(O/f"{k}_{c}.npz",T=T,V=np.packbits(V),at=at,r=r); cv2.imwrite(str(O/f"{k}_{c}.sharp.png"),p); old=cv2.resize(d["strip"],(sharp.L,sharp.H),interpolation=cv2.INTER_CUBIC); cv2.imwrite(str(O/f"{k}_{c}.old.png"),old); o.append((k,c,len(at),round(float(np.median(r)),2),round(time.time()-t)))
    return o
if __name__=="__main__":
    with ProcessPoolExecutor(3) as ex:
        for o in ex.map(one,sys.argv[1:]): print(o,flush=True)
