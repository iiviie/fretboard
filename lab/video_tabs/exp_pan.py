import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import numpy as np,soundfile as sf
from video_tabs import ear
from video_tabs.notes import *
y,sr=sf.read(DATA/"sep/megaguitar/avivi/guitar.wav",dtype="float32"); L,R=y[:,0],y[:,1]; raw,sr2=sf.read(DATA/"audio/avivi.wav",dtype="float32"); print("stem shape",y.shape,"L/R correlation %.2f"%np.corrcoef(L,R)[0,1])
ref={g:load(DATA/f"ref/avivi_{g}.json")["notes"] for g in ("g1","g2")}; both=sorted(ref["g1"]+ref["g2"],key=lambda n:n["t"])
def notes(x): return ear.transcribe((x/(np.percentile(np.abs(x),99.8)+1e-9)).astype("float32"),sr,"models/ear-b1.onnx")
def f(n,r): s=score(r,n,span=(r[0]["t"]-.1,r[-1]["off"]))["note"]; return "%.2f (p %.2f r %.2f)"%(s["f"],s["p"],s["r"])
def f0(n,r): return score(r,n,span=(r[0]["t"]-.1,r[-1]["off"]))["note"]["f"]
m=notes((L+R)/2); print("mono           g1",f(m,ref["g1"]),"g2",f(m,ref["g2"]))
for a in (0,.2,.3535,.5,.7):
    A,B=notes(L-a*R),notes(R-a*L); print(f"unmix a={a:.2f}   L->g1",f(A,ref["g1"]),"R->g2",f(B,ref["g2"]),"| crossed L->g2 %.2f R->g1 %.2f"%(f0(A,ref["g2"]),f0(B,ref["g1"])))
