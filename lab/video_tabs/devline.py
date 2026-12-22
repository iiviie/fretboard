"""Candidates side by side on the development clips only.   python devline.py SUFFIX..."""
import os; os.environ["OMP_NUM_THREADS"]="1"
from ladder import *
C=[(a,b,g,n,bar,rel,h) for a,b,g in ((0,0,1),(.4,.2,.4),(.3,.1,.6),(.25,.25,.5)) for n in (1.6,1.) for bar in (.4,.5,.6) for rel in (0,.6,.7) for h in (0,.15)]
if __name__=="__main__":
    with ProcessPoolExecutor(4) as ex:
        for suf in sys.argv[1:]:
            R=dict(ex.map(run,[(k,suf,C) for k in D_]))
            for w in dict.fromkeys(c[:3] for c in C): j=max((j for j in range(len(C)) if C[j][:3]==w),key=lambda j:mean(R,j,D_)); print("%-4s %-36s"%(suf,C[j]),line(R,j,D_),flush=True)
