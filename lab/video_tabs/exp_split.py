"""How the present ear does on takes that went through the separator, and whether their labels sit in time."""
import sys,numpy as np,warnings; warnings.simplefilter("ignore")
from concurrent.futures import ProcessPoolExecutor
from video_tabs import ear; from video_tabs.notes import *
def f(a):
    s,i,m=a; A=np.load(DATA/f"synth/{s}/audio.npy",mmap_mode="r"); z=np.load(DATA/f"synth/{s}/labels.npz"); y=A[i].astype("float32")/32000
    r=[dict(t=float(n[0]),off=float(n[1]),midi=int(n[3]),string=int(n[2])) for n in z["notes"][z["take"]==i] if n[4]!=4]; n=ear.transcribe(y,ear.SR,m,fuse="auto")
    d=[n[j]["t"]-r[k]["t"] for k,j in match(r,n)]; s_=score(r,n); return s_["note"]["p"],s_["note"]["r"],s_["note"]["f"],np.median(d) if d else 0
if __name__=="__main__":
    m=sys.argv[2] if len(sys.argv)>2 else "models/ear-b1.onnx"; n=len(np.load(DATA/f"synth/{sys.argv[1]}/audio.npy",mmap_mode="r"))
    with ProcessPoolExecutor(4) as ex: R=np.array(list(ex.map(f,[(sys.argv[1],i,m) for i in range(min(n,20))])))
    print(np.round(R,2)); print("mean",np.round(R.mean(0),3))
