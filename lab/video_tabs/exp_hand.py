"""How much should the seen hand count in the choice of strings? The price of a fret outside the hand (cost), how far outside is free (slack), where it stops (cap).
python exp_hand.py       four filmed clips, every setting, and what is left when each clip is left out of the choosing"""
import os,sys,pickle,itertools,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import numpy as np
from concurrent.futures import ProcessPoolExecutor
import tab
from video_tabs import ear,eye,finger,watch,hear as ears
from video_tabs.notes import *
KEYS=("killshot","reflections","zeher_yt","zeher_ig")
def ready(ns,hand):
    """notes with their strings' sound weighed as tab.join does it"""
    F=[dict(x,how=x.get("how","pick")) for x in ns]; finger.W["voice"]=0.; d=finger.assign([dict(x) for x in F],eye.seer(hand)); on=[0<=int(x["t"]*watch.FPS)<len(hand) and np.isfinite(hand[int(x["t"]*watch.FPS)]).all() for x in F]
    if any(x.get("voice") is not None for x in F):
        ok=ears.calibrate(F,d,on)
        [x.update(voice=x["voice"]*(1. if k or ok else 2.)) for x,k in zip(F,on)]
    return F
def play(F,hand,c,voice=.15,**w): finger.W["voice"]=voice; return finger.tidy(finger.assign([dict(x) for x in F],eye.seer(hand,cost=c[0],slack=c[1],cap=c[2]),w=w or None))
def one(a):
    k,G=a; R=dict((q[0],q) for q in pickle.load(open(DATA/"judge/film_done.pkl","rb"))); hand=R[k][2]; T=load(DATA/f"ref/{k}.json")["notes"]; sp=(T[0]["t"]-.1,T[-1]["off"]); F=ready(pickle.load(open(DATA/"judge/voiced2.pkl","rb"))[k],hand); return [score(T,play(F,hand,g[:3],g[3]),span=sp)["tab"]["f"] for g in G]
if __name__=="__main__":
    if "v" in sys.argv:
        V=(0.,.15,.25,.4,.6,.8,1.,1.4,2.); S=[one((k,[(.55,1.,4.,v) for v in V])) for k in KEYS]; print(" "*12,V)
        for k,s in zip(KEYS,S): print("%-12s"%k,np.round(s,3))
        print("mean        ",np.round(np.mean(S,0),3)); sys.exit()
    G=[(.55,1.,4.,.15)]+list(itertools.product((.55,.8,1.2,1.8,2.5),(0.,.5,1.),(4.,8.,14.),(.15,.4,.8)))
    with ProcessPoolExecutor(2) as ex: S=np.array(list(ex.map(one,[(k,G) for k in KEYS])))
    m=S.mean(0); print("now",np.round(S[:,0],3),"mean %.3f"%m[0])
    for i in np.argsort(-m)[:14]: print(G[i],np.round(S[:,i],3),"mean %.3f"%m[i])
    lo=[]
    for i,k in enumerate(KEYS): r=np.delete(S,i,0).mean(0); j=int(np.argmax(r)); lo.append(S[i,j]); print("without",k,"->",G[j],"%.3f (now %.3f)"%(S[i,j],S[i,0]))
    print("left out: mean %.3f, now %.3f"%(np.mean(lo),m[0]))
    for n,ax in (("cost",0),("slack",1),("cap",2),("voice",3)): print(n,{v:round(float(np.mean([m[i] for i in range(1,len(G)) if G[i][ax]==v])),3) for v in sorted({g[ax] for g in G})})
