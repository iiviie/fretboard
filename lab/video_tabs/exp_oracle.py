"""What would the tab be if every neck were numbered right? GuiFiR's val clips, the answer key picks among the numberings considered.   python exp_oracle.py"""
import os,sys,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import numpy as np
from concurrent.futures import ProcessPoolExecutor
import guifir_tab as g; from guifir import labels,rulers,song,TUNED
from video_tabs import number
TOTAL=number.total
def one(k):
    import tab; L=labels("val"); U=rulers("val"); h=[(a,ns) for a,ns,_ in pickle.load(open(g.D/f"{k}.hear.pkl","rb"))]; n,seen,lost,box=pickle.load(open(g.D/f"{k}.look.pkl","rb")); T=g.truth(L[k],song(k)); o=[]
    for right in (False,True):
        number.total=TOTAL                                                      # a worker does many clips: the last clip's key must not stay
        if right:
            idx,s=seen[0]; off=lambda law:(lambda e:9. if e is None else abs(e))(g.off(L[k],U[k],idx,s,law,box)); number.total=lambda f,w=None:off(f["law"])
        done,hand,cams,_=tab.join(h,n,seen); E=[x for x in done[0] if x.get("fret") is not None]; o.append((g.f1(T,E,g.TUNES,L[k][0]["capo"])[0],None if not right else min((off(c["law"]) for c in cams if "law" in c),default=9.)))
    return k,o[0][0],o[1][0],o[1][1]
if __name__=="__main__":
    K=list(labels("val"))
    with ProcessPoolExecutor(3) as ex: R=list(ex.map(one,K))
    for r in R: print("%-26s tab %.2f, numbered by the key %.2f (left over %.1f frets)"%r)
    Z=[r for r in R if song(r[0]) not in TUNED]; print("standard tuning, %d clips: %.3f -> %.3f"%(len(Z),np.mean([r[1] for r in Z]),np.mean([r[2] for r in Z])))
