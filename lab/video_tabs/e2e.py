"""End to end on the clips with a reference: pitches heard, strings seen. tab F1 = right string AND fret AND time."""
import sys,pickle,numpy as np
from concurrent.futures import ProcessPoolExecutor
from sweep import run,ref,LEADS
from video_tabs.eye import number_frets
from video_tabs.finger import assign
from video_tabs.notes import *
def one(k):
    s,n=run(k,dict(voice=.32,jump=3.0)); r,sp=ref(k)
    blind=score(r,assign([dict(x) for x in n]),span=sp)
    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); R=number_frets(d,n); a=R[0][7]
    given=number_frets(d,[dict(t=x["t"],midi=x["midi"]) for x in r])[0][5]
    seen=score(r,a,span=sp); save(DATA/f"out_{k}.json",[{q:(v.item() if hasattr(v,"item") else v) for q,v in x.items()} for x in a])
    same=np.allclose(R[0][5],given,rtol=.1,atol=8); margin=R[1][0]-R[0][0] if len(R)>1 else 9
    return f"{k:12s} notes {s['note']['f']:.2f}  tab, sound only {blind['tab']['f']:.2f}  tab, with video {seen['tab']['f']:.2f}  same numbering as with true pitches: {same}  margin {margin:.2f}"
if __name__=="__main__":
    with ProcessPoolExecutor(4) as ex:
        for l in ex.map(one,sys.argv[1:] or LEADS): print(l,flush=True)
