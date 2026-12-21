"""Where the end-to-end tab loses points: note missed, wrong octave, wrong pitch, or right note on the wrong string."""
import json,numpy as np,collections
from video_tabs.notes import *; from sweep import LEADS
for k in LEADS:
    r=load(DATA/f"ref/{k}.json")["notes"]; e=load(DATA/f"out_{k}.json")["notes"] if isinstance(json.load(open(DATA/f"out_{k}.json")),dict) else json.load(open(DATA/f"out_{k}.json"))
    c=collections.Counter(); D=collections.Counter()
    for n in r:
        near=[x for x in e if abs(x["t"]-n["t"])<=.08]; same=[x for x in near if x["midi"]==n["midi"]]
        if same: ok=any(x["string"]==n["string"] for x in same); c["right" if ok else "string"]+=1; D[0 if ok else same[0]["string"]-n["string"]]+=1
        elif any((x["midi"]-n["midi"])%12==0 for x in near): c["octave"]+=1
        elif near: c["pitch:"+",".join(sorted({str(x["midi"]-n["midi"]) for x in near}))]+=1
        elif any(abs(x["t"]-n["t"])<=.2 and x["midi"]==n["midi"] for x in e): c["late/early"]+=1
        else: c["missed"]+=1
    span=(r[0]["t"]-.1,r[-1]["off"]); extra=sum(1 for x in e if span[0]<=x["t"]<=span[1] and not any(abs(x["t"]-n["t"])<=.08 and (x["midi"]-n["midi"])%12==0 for n in r))
    print(k,len(r),"ref",sum(span[0]<=x["t"]<=span[1] for x in e),"est | extra",extra,dict(c.most_common(9)),"string offset",dict(D))
