"""How far is the seen hand from the reference fret? 0 = fret under the hand's span."""
import pickle,sys
from look import *; from video_tabs.eye import *; from video_tabs.notes import *
for k in sys.argv[1:] or ["killshot","reflections","zeher_yt","zeher_ig"]:
    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); r=load(DATA/f"ref/{k}.json")["notes"]
    R=number_frets(d,[dict(t=n["t"],midi=n["midi"]) for n in r])[0]; h=R[6]; print('   camera mm (along, across, above)',None if camera(d,R[5]) is None else camera(d,R[5]).round()); H=np.array([h[min(len(h)-1,int(n["t"]*10))] for n in r]); f=np.array([n["fret"] for n in r])
    out=np.maximum(0,np.maximum(H[:,0]-f,f-H[:,1])); print(k,"known",np.isfinite(H[:,0]).mean().round(2),"mean offset",np.nanmean(H.mean(1)-f).round(2),"| outside the hand by: median",np.nanmedian(out).round(2),"within 1:",(out<=1).mean().round(2),"within 2:",(out<=2).mean().round(2))
