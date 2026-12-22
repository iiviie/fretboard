"""Are missed notes absent from the candidates, or there and turned down?  Recall and count of candidates as the bar drops."""
import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import numpy as np
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip
from video_tabs import ear,bp
from video_tabs.notes import *
KS=["killshot","reflections","zeher_yt","zeher_ig","avivi_g1","avivi_g2"]+[f"gt{i:02d}_mix" for i in range(1,9)]
def f(k):
    y,sr,r,sp=clip(k); p=ear.posteriors(y,sr,"models/ear-b1.onnx"); p["bp"]=bp.posteriors(np.clip(np.asarray(y,"float32")/(np.percentile(np.abs(y),99.8)+1e-9)*.8,-1,1),sr); o=[]
    n=ear.transcribe(y,sr,"models/ear-b1.onnx",fuse="auto"); s=score(r,n,span=sp); o.append(("now",s["note"]["p"],s["note"]["r"],s["nest"]/s["nref"]))
    for on in (.4,.25,.15,.08,.04):
        a=ear.decode({**p},on=on,soft=on,fr=min(.25,on),again=.07,held=min(.7,on*1.5),ring=0); b=ear.decode({**p},**{**ear.FUSED,"on":on,"held":on,"fr":min(.3,on)})
        u=list(a)
        for x in b:
            if not any(abs(x["t"]-z["t"])<.05 and x["midi"]==z["midi"] for z in u): u.append(x)
        s=score(r,u,span=sp); o.append((on,s["note"]["p"],s["note"]["r"],s["nest"]/s["nref"]))
    return k,o
if __name__=="__main__":
    with ProcessPoolExecutor(4) as ex:
        for k,o in ex.map(f,KS): print("%-12s"%k,"  ".join("%s: r%.2f p%.2f x%.1f"%(a,r,p,n) for a,p,r,n in o),flush=True)
