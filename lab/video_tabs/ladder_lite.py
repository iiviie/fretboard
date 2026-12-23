"""The hand-set mix (ladder.picks) without the evaluation set around it."""
import numpy as np; from video_tabs import judge; from scipy.ndimage import maximum_filter1d,gaussian_filter1d
def picks(p,c,gap=.06):
    """c: weights of ear, basic-pitch, big; gain of big; bar; bar relative to the clip's own sure notes; how much more a sounding pitch must show"""
    a,b,g,gain,bar,rel,held,*both=c; A=np.maximum(p["onset"],p["soft"]); O=a*A+b*p["bo"]+g*np.minimum(1,gain*p["go"])
    if both and both[0]: O=np.maximum(O,both[0]*np.minimum(A,p["bo"]))  # two small ears that agree are not outvoted
    O=gaussian_filter1d(O,.6,axis=0); N=a*p["note"]+b*p["bn"]+g*p["gn"]; M=maximum_filter1d(O,2*int(gap*judge.FPS)+1,axis=0); T,P=np.nonzero((O>=.12)&(O>=M)); s=O[T,P]; q=s[s>.25]
    if rel and len(q): bar=min(bar,rel*np.percentile(q,75))
    o=[]
    for t,m,x in zip(T,P,s):
        if x<bar or N[t:t+6,m].max(initial=0)<.2 or (held and x<bar+held and N[max(0,t-6):t,m].min(initial=1)>.5): continue
        o.append(dict(t=t/judge.FPS,midi=m+judge.LOW,conf=float(x)))
    return o
def hand(p,c):
    """picks() for evidence that keeps the big ears apart"""
    q={k:np.asarray(v,"float32") for k,v in p.items() if k not in ("GO","GN")}; q["go"]=np.mean([np.asarray(g,"float32") for g in p["GO"]],0); q["gn"]=np.mean([np.asarray(g,"float32") for g in p["GN"]],0); return picks(q,c)
