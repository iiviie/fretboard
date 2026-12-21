import sys,json,pickle,time
from look import *; from video_tabs.eye import *; from strings import how; from video_tabs.notes import *
k=sys.argv[1]; c=DATA/f"cache/{k}.eye.pkl"
if not c.exists() or "-f" in sys.argv:
    J=json.load(open(DATA/f"hands_out/{k}.json")); d=study_frames(np.load(DATA/f"cache/{k}.frames.npy"),J["frames"]); pickle.dump(d,open(c,"wb"))
d=pickle.load(open(c,"rb")); r=load(DATA/f"ref/{k}.json")["notes"]; ns=[dict(t=n["t"],midi=n["midi"],how=how(n)) for n in r]
acc=lambda a:np.mean([x["string"]==y["string"] for x,y in zip(r,a)])
number_frets(d,ns[:1]); print(k,"bridge side",round(bridge_side(d),2),"lean at ends",[round(d["lean"][0]*x+d["lean"][1],2) for x in (300,700)],"playability alone",round(acc(assign(ns)),2))
for tot,sc,b,co,kn,p,h,a,odd in number_frets(d,ns)[:30]:
    off=np.nanmean([h[min(len(h)-1,int(n["t"]*10))].mean()-n["fret"] for n in r])
    print(f"   {k} total {tot:.2f} wires {sc:.2f} dots {b:+.2f} notwood {odd:.2f} cost {co:.2f} hand known {kn:.2f} nut {p[0]:.0f} 12th {p[1]:.0f} c {p[2]:.2f}  strings right {acc(a):.2f}  hand-minus-fret {off:+.1f}",flush=True)
