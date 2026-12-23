"""Study reels again, starting from where the board net sees the neck -> data/seen2/<id>_<camera>.pkl and data/necks/re_<...>.sharp.png   python exp_restudy.py ID_CAMERA..."""
import sys,time,pickle,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import watch,views,find,number; from video_tabs.notes import DATA
O=DATA/"seen2"; O.mkdir(exist_ok=True)
def one(key):
    cv2.setNumThreads(2); t=time.time(); f=O/f"{key}.pkl"
    if f.exists(): return key+" kept"
    try:
        k,c=key.rsplit("_",1); F=watch.frames(DATA/f"reels/{k}.mp4"); y0,y1,x0,x1=watch.picture_box(F); raw=F[:,y0:y1,x0:x1]; F,_=watch.brighten(raw); idx=views.cameras(F)[int(c)]; F,raw=F[idx],raw[idx]; ref=find.reference(raw,min(1,900/max(F.shape[1:3])))
        if ref is None: return key+" no neck seen"
        d,q=views.study(F,watch.hands(F),raw,ref); pickle.dump((idx,d),open(f,"wb")); cv2.imwrite(str(DATA/f"necks/re_{key}.sharp.png"),d["sharp"]); return "%s ladder %.2f (%s) %.0f s"%(key,q,"a neck" if q>=number.NECK else "no",time.time()-t)
    except Exception as e: return f"{key} failed {type(e).__name__} {e}"
if __name__=="__main__":
    with ProcessPoolExecutor(2) as ex:
        for s in ex.map(one,sys.argv[1:]): print(s,flush=True)
