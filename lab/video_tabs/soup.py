"""Old weights and new ones averaged: does the mix read both kinds of guitar?   python soup.py OLD.pt NEW.pt FOLD(first|second|all) SHARE...   -> data/models/board/soup_<new>_<share>.pt
Reels: the 43 necks with known frets (their numbers were read by AI agents). Lessons: GuiFiR's val clips of the channels NEW never saw."""
import sys,pickle,warnings; warnings.simplefilter("ignore"); import torch,numpy as np; from pathlib import Path
from video_tabs import boardnet as bn; from video_tabs.notes import DATA; import train_real as tr; from train_guifir import judge; from guifir import FOLD
if __name__=="__main__":
    old,new,fold=sys.argv[1:4]; a,b=(torch.load(f,map_location="cpu",weights_only=True)["weights"] for f in (old,new)); V=pickle.load(open(DATA/"guifir_pack.pkl","rb")); seen={z["series"] for z in V["train"] if fold=="all" or z["series"] not in FOLD[fold]}; far=[z for z in V["val"] if z["series"] not in seen]; near=[z for z in V["val"] if z["series"] in seen]; D="mps" if torch.backends.mps.is_available() else "cpu"
    for s in map(float,sys.argv[4:]):
        w={k:(a[k].float()*(1-s)+b[k].float()*s if a[k].is_floating_point() else a[k]) for k in a}; net=bn.make(False); net.load_state_dict(w); net=net.to(D).eval(); f=DATA/f"models/board/soup_{Path(new).stem}_{int(s*100)}.pt"; bn.save(net,str(f),step=0); T=tr.test(net,list(tr.players()),6,False); t=np.array([q[1:] for q in T])
        print("share of the new %.2f | reels: found %.2f, clips %d of %d, frames %.2f, every fret %.2f"%(s,t[:,0].mean(),(np.abs(t[:,1])<.5).sum(),len(t),t[:,3].mean(),t[:,2].mean()),"| lessons, unseen channels:",{k:round(float(v),2) for k,v in judge(net,far).items()},"| seen:",{k:round(float(v),2) for k,v in judge(net,near).items()} if near else "-",flush=True)
