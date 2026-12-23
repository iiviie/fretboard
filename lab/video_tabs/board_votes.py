"""What the board net says about each numbered neck: its frets at places along the study's strip, frame by frame -> data/judge/board_votes_<tag>.pkl
python board_votes.py WEIGHTS TAG [KEY...]      (needs data/seen, the reels and sharp.py's coordinates; 12 frames each)"""
import sys,pickle,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ThreadPoolExecutor
from video_tabs import watch,find,boardnet as bn; from video_tabs.notes import DATA
def frames(k,idx): F=watch.frames(DATA/f"reels/{k}.mp4"); y0,y1,x0,x1=watch.picture_box(F); return F[:,y0:y1,x0:x1][idx]
if __name__=="__main__":
    net=bn.load(sys.argv[1]); f=DATA/f"judge/board_votes_{sys.argv[2]}.pkl"; R=pickle.load(open(f,"rb")) if f.exists() else {}; K=sys.argv[3:] or sorted(p.name[:-10] for p in (DATA/"necks").glob("*_[0-9].sharp.png") if not p.name.startswith(("re_","film_")))
    for key in K:
        if key in R: continue
        k,c=key.rsplit("_",1); idx,d=pickle.load(open(DATA/f"seen/{k}.pkl","rb"))[1][int(c)]; R[key]=find.votes(frames(k,idx),d,12,net); print(key,len(R[key]),"frames speak",flush=True); pickle.dump(R,open(f,"wb"))
