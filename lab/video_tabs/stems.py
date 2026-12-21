"""Which input should the trackers hear? Stem vs mid vs side vs mix, basic-pitch and salience."""
import sys, numpy as np, soundfile as sf
from video_tabs.bp import posteriors
from video_tabs.lead import transcribe
from video_tabs.notes import *
from base import decode
for k in sys.argv[1:]:
    g,sr=sf.read(f"data/sep/megaguitar/{k}/guitar.wav"); x,_=sf.read(f"data/audio/{k}.wav")
    db=lambda a:round(float(20*np.log10(np.sqrt((a**2).mean())+1e-9)),1)
    print(k,"rms stem",db(g),"mix",db(x),"stem side",db(g[:,0]-g[:,1]),"mix side",db(x[:,0]-x[:,1]))
    r=load(DATA/f"ref/{k}.json")["notes"]; sp=(r[0]["t"]-.1,r[-1]["off"])
    for name,y in dict(stem=g.mean(1),stem_side=(g[:,0]-g[:,1])/2,mix=x.mean(1),mix_side=(x[:,0]-x[:,1])/2).items():
        if db(y)<-60: continue
        y=np.clip(y/np.percentile(abs(y),99.5)*.7,-1,1); p=posteriors(y,sr)
        b=max((score(r,decode(p,a,.3),span=sp)["note"] for a in(.3,.45,.6)),key=lambda s:s["f"]); l=score(r,transcribe(y,sr),span=sp)["note"]
        print(f"   {name:10s} neural {b}   salience {l}",flush=True)
