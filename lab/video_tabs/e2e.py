"""End to end with the trained ear: notes from ear-*.onnx, strings from the video. python e2e2.py [model] """
import sys,pickle,numpy as np,soundfile as sf,librosa
from concurrent.futures import ProcessPoolExecutor
from video_tabs import ear
from video_tabs.eye import number_frets
from video_tabs.finger import assign
from video_tabs.notes import *
SET=dict(on=.6,soft=.5,held=.9,again=.12)
def one(a):
    k,model=a; y,sr=sf.read(DATA/f"sep/megaguitar/{k}/guitar.wav"); y=y.mean(1) if y.ndim>1 else y
    n=ear.transcribe(y.astype("float32"),sr,model,**SET); r=load(DATA/f"ref/{k}.json")["notes"]; sp=(r[0]["t"]-.1,r[-1]["off"])
    n=[{**x,"how":x.get("how","pick")} for x in n]; blind=score(r,assign([dict(x) for x in n]),span=sp)
    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); R=number_frets(d,n); s=score(r,R[0][7],span=sp)
    save(DATA/f"out_{k}.json",[{q:(v.item() if hasattr(v,"item") else v) for q,v in x.items()} for x in R[0][7]])
    return k,s["note"]["f"],blind["tab"]["f"],s["tab"]["f"],R[1][0]-R[0][0]
if __name__=="__main__":
    m=sys.argv[1] if len(sys.argv)>1 else "models/ear-a2.onnx"
    with ProcessPoolExecutor(2) as ex: T=list(ex.map(one,[(k,m) for k in ("killshot","reflections","zeher_yt","zeher_ig")]))
    for t in T: print("%-12s notes %.2f  tab, sound only %.2f  tab, with video %.2f  numbering margin %.2f"%t)
    print("mean         notes %.2f  tab, sound only %.2f  tab, with video %.2f"%tuple(np.mean([t[1:4] for t in T],0)))
