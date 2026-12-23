"""The hand is on screen for half of a clip only: strings of the other half, joined as tab.py joins them.   python exp_teach_half.py
Four filmed clips (tab F against Astra in the hidden half) and the taught reels (right string on the hidden half's certain labels; the mix comes from the other folds)"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import pickle; from exp_teach_judge import *; from video_tabs import eye
def join(ns,V,hand,half):
    """strings for all notes; the picture (and the tuning) only from the other half"""
    t=np.array([n["t"] for n in ns]); mid=len(hand)/20; on=(t>=mid) if half==0 else (t<mid); h=hand.copy(); i=np.arange(len(h))/10; h[(i<mid) if half==0 else (i>=mid)]=np.nan; see=eye.seer(h); K=[bool(o) and np.isfinite(h[min(len(h)-1,int(x*10))]).all() for o,x in zip(on,t)]
    finger.W["voice"]=0.; done=finger.assign([dict(n,voice=None) for n in ns],see)
    if V is None: return done,~on
    q=[dict(n,voice=v.copy()) for n,v in zip(ns,V)]; ok=hear.calibrate(q,done,K)
    for x,k in zip(q,K): x["voice"]=x["voice"]*(1. if k else 3.3 if ok else 8.)
    finger.W["voice"]=.15; return finger.assign(q,see),~on
if __name__=="__main__":
    L=reels(); net=tn.load(str(DATA/"models/live/tab.pt")); plain=teach.Side(net,3).eval(); R={}; T_=dict(np.load(P/"habit.npz")); sd=teach.load(P/"side_two.pt",net); T2=dict(np.load(P/"habit_two.npz")); W=("picture and playability only","as it is (t2)","sound, habit and bias weighed","taught: two","taught: two, habit and bias weighed")
    for k,l,_,r,hand,_ in pickle.load(open(P/"film_labels.pkl","rb")):
        ns=[dict(x) for x in json.loads((P/f"notes_{k}.json").read_text())]; v=voice(names(hears(plain,feats(k)[0]),ns)); v2=voice(names(hears(sd,feats(k)[0]),ns)); m=[n["midi"] for n in ns]
        for n,V in zip(W,(None,v,teach.weighed(v,m,T_),v2,teach.weighed(v2,m,T2))):
            for h in (0,1): o,hid=join(ns,V,hand,h); mid=len(hand)/20; sp=(r[0]["t"]-.1,mid) if h==0 else (mid,r[-1]["off"]); R.setdefault(n,{}).setdefault(k,[]).append(score(r,o,span=sp)["tab"]["f"])
    FILM=("killshot","reflections","zeher_yt","zeher_ig"); table([(n,["%.3f"%np.mean(R[n][k]) for k in FILM]+["%.3f"%np.mean([np.mean(R[n][k]) for k in FILM])]) for n in W],(*FILM,"mean"),"tab F in the half without picture")
