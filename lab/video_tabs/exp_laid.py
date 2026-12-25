"""The straightened neck pictures once more, now that their frames are really laid on each other (sharp.ridge gave NaN on flat areas, so on 20 of 71 necks nothing was)
-> data/necks2/<id>_<camera>.sharp.png     python exp_laid.py [--minutes N] [KEY...]       then:  SHARP=necks2 python exp_all.py -f"""
import sys,json,time,pickle,argparse,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import follow, watch,sharp,count; from video_tabs.notes import DATA
O=DATA/"necks2"; O.mkdir(exist_ok=True)
def one(k):
    follow.threads(1); t=time.time(); F=watch.frames(DATA/f"reels/{k}.mp4"); y0,y1,x0,x1=watch.picture_box(F); F=F[:,y0:y1,x0:x1]; o=[]
    for c,(idx,d) in enumerate(pickle.load(open(DATA/f"seen/{k}.pkl","rb"))[1]):
        M={}; T,V,at,r=sharp.stack(F[idx],d); p=sharp.picture(T,V,d["strip"],M); cv2.imwrite(str(O/f"{k}_{c}.part.png"),p); (O/f"{k}_{c}.part.png").rename(O/f"{k}_{c}.sharp.png"); old=DATA/f"necks/{k}_{c}.sharp.png"; g=lambda q:round(float((count.ladder(q,top=1)[0] or [[0]])[0][0]),2)
        o.append("%s_%d: %d of %d frames laid, on the strip %s, ladder %s -> %.2f"%(k,c,(r>0).sum(),len(r),"like" in M,g(cv2.imread(str(old))) if old.exists() else "-",g(p)))
    return "\n".join(o)+"  | %.0f s"%(time.time()-t)
if __name__=="__main__":
    a=argparse.ArgumentParser(); a.add_argument("keys",nargs="*"); a.add_argument("--minutes",type=float,default=7); a=a.parse_args(); t0=time.time(); T=json.loads((DATA/"necks/truth.json").read_text()); K=sorted(p.stem for p in (DATA/"seen").glob("*.pkl")); known={k.rsplit("_",1)[0] for k in T}; K=a.keys or sorted(K,key=lambda k:k not in known); K=[k for k in K if not list(O.glob(f"{k}_*.sharp.png"))]; done=0
    with ProcessPoolExecutor(3) as ex:
        for i in range(0,len(K),3):
            if time.time()-t0>a.minutes*60: break
            for s in ex.map(one,K[i:i+3]): print(s,flush=True); done+=1
    print("left",len(K)-done)
