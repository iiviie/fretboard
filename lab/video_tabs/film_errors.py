"""Where the four filmed clips lose their points: every extra, missed and misplaced note with what was heard.   python film_errors.py [KEY...]"""
import os,sys,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import numpy as np
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
import tab
from video_tabs.notes import *
from video_tabs import eye,watch
def one(k):
    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); ns=[{**x,"how":x.get("how","pick")} for x in pickle.load(open(DATA/"judge/voiced2.pkl","rb"))[k]]
    import cv2; d["sharp"]=cv2.imread(str(DATA/f"necks/film_{k}.sharp.png")); n=len(d["joints"]); done,hand,cams,_=tab.join([("",ns)],n,[(np.arange(n),d)]); return k,done[0],hand
if __name__=="__main__":
    K=sys.argv[1:] or ["killshot","reflections","zeher_yt","zeher_ig"]
    with ProcessPoolExecutor(2) as ex: R=list(ex.map(one,K))
    pickle.dump(R,open(DATA/"judge/film_done.pkl","wb"))
    for k,E,hand in R:
        T=load(DATA/f"ref/{k}.json")["notes"]; a,b=T[0]["t"]-.1,T[-1]["off"]; E=[x for x in E if a<=x["t"]<=b and x.get("fret") is not None]; M=match(T,E); hit={i:j for i,j in M}; used=set(hit.values())
        wrong=[(T[i],E[j]) for i,j in hit.items() if (T[i]["string"],T[i]["fret"])!=(E[j]["string"],E[j]["fret"])]; miss=[t for i,t in enumerate(T) if i not in hit]; extra=[x for j,x in enumerate(E) if j not in used]
        print("\n== %s: true %d ours %d hit %d | misplaced %d missed %d extra %d"%(k,len(T),len(E),len(hit),len(wrong),len(miss),len(extra)))
        h=lambda t:hand[min(len(hand)-1,int(t*watch.FPS))]
        for t,e in wrong: print("  misplaced %6.2fs midi %d  theirs %s/%d ours %s/%d  conf %.2f hand %s voice %s"%(t["t"],t["midi"],"eBGDAE"[t["string"]],t["fret"],"eBGDAE"[e["string"]],e["fret"],e.get("conf",0),np.round(h(e["t"]),1),None if e.get("voice") is None else np.round(e["voice"],1)))
        near=lambda x,L:min(((abs(y["t"]-x["t"]),y["midi"]-x["midi"]) for y in L if abs(y["t"]-x["t"])<.15),default=None)
        for m in miss: print("  missed    %6.2fs midi %d %s/%d len %.2f  nearest ours %s"%(m["t"],m["midi"],"eBGDAE"[m["string"]],m["fret"],m["off"]-m["t"],near(m,extra)))
        for x in extra: print("  extra     %6.2fs midi %d %s/%d conf %.2f len %.2f  nearest missed %s, same pitch before %s"%(x["t"],x["midi"],"eBGDAE"[x["string"]],x["fret"],x.get("conf",0),x["off"]-x["t"],near(x,miss),min((round(x["t"]-y["t"],2) for y in E if y["midi"]==x["midi"] and y["t"]<x["t"]),default=None)))
