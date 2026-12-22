"""How much of what the ear hears does basic-pitch hear too? No reference is used for the gate."""
import sys; sys.path.insert(0,"."); sys.path.insert(0,"data"); import warnings; warnings.simplefilter("ignore")
import numpy as np
from concurrent.futures import ProcessPoolExecutor
from evaluate import *
from video_tabs import ear,bp
from exp_duo import get,O
def f(k):
    y,sr,r,sp=get(k); p=ear.posteriors(y,sr,O); q=bp.posteriors(np.clip(y*.8,-1,1),sr); n=ear.decode({a:b.copy() for a,b in p.items()},held=.8,ring=0); h=[]
    for x in n:
        t=int(x["t"]*ear.FPS); h.append(q["note"][t:t+8,x["midi"]-21].max(initial=0))
    h=np.array(h); a=score(r,n,span=sp)["note"]["f"]; b=score(r,ear.decode({**p,"bp":q},**ear.FUSED),span=sp)["note"]["f"]
    return k,len(n),(h>.3).mean(),(h>.5).mean(),np.median(h),a,b
if __name__=="__main__":
    with ProcessPoolExecutor(5) as ex: R=list(ex.map(f,DEV+TEST))
    for x in sorted(R,key=lambda x:x[2]): print("%-12s notes %4d heard>.3 %.2f >.5 %.2f median %.2f | alone %.3f fused %.3f %+.3f"%(*x,x[6]-x[5]))
