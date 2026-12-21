import json,numpy as np
from video_tabs.notes import *; from sweep import LEADS
P=lambda a:"/".join(f"{v:.2f}" for v in np.percentile(a,[10,50,90])) if len(a) else "-"
for k in LEADS:
    r=load(DATA/f"ref/{k}.json")["notes"]; e=load(DATA/f"out_{k}.json")["notes"]; sp=(r[0]["t"]-.1,r[-1]["off"]); e=[x for x in e if sp[0]<=x["t"]<=sp[1]]
    g=lambda x:[n for n in r if abs(x["t"]-n["t"])<=.08]
    good=[x for x in e if any(n["midi"]==x["midi"] for n in g(x))]; octv=[(x["midi"]-n["midi"],n) for x in e for n in g(x) if x["midi"]!=n["midi"] and (x["midi"]-n["midi"])%12==0]; bad=[x for x in e if not any((n["midi"]-x["midi"])%12==0 for n in g(x))]
    print(k); 
    for nm,s in (("good",good),("extra",bad)): print("  ",nm,len(s),"dur",P([x["off"]-x["t"] for x in s]),"attack",P([x["attack"] for x in s]),"conf",P([x["conf"] for x in s]),"repick",sum(bool(x.get("repick")) for x in s),{h:sum(x["how"]==h for x in s) for h in ("pick","slide","hammer","pull","bend")})
    print("   extra: same pitch as note still sounding",sum(any(n["midi"]==x["midi"] and n["t"]<x["t"]<n["off"]+.05 for n in r) for x in bad),"in a reference gap",sum(not any(n["t"]-.05<x["t"]<n["off"]+.05 for n in r) for x in bad),"| octave err",[o for o,_ in octv],"at",[round(n["t"],1) for _,n in octv])
