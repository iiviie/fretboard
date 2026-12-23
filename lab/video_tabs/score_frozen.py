"""Frozen predictions against the truth read afterwards.   python score_frozen.py TAG..."""
import sys,json,numpy as np; from video_tabs import number; from video_tabs.notes import DATA; from exp_count import off
SURE=dict(old=.1,new=.8)  # each method's own bar, as margins: they are different quantities
T=json.loads((DATA/"necks/truth.json").read_text()); P={}
for t in sys.argv[1:]: P.update(json.loads((DATA/f"judge/frozen_{t}.json").read_text())["necks"])
tab=dict(old=[],new=[]); real=[k for k in P if T.get(k,{}).get("frets")]; fake=[k for k in P if k in T and T[k].get("neck") is False]; rest=[k for k in P if k not in real+fake]
for k in sorted(real):
    s="%-16s"%k
    for h in ("old","new"):
        r=P[k][h]
        if "law" not in r or (h=="new" and r["ladder"]<number.NECK): tab[h].append((None,0)); s+="| %s says nothing (ladder %s) "%(h,round(r.get("ladder",0),2)); continue
        a,b=off(r["law"],k,T[k]["frets"]); ok=abs(a)<.7 and b<.9; tab[h].append((ok,r["margin"])); s+="| %s %-5s off %+5.1f margin %.2f "%(h,"ok" if ok else "WRONG",a,r["margin"])
    print(s)
for h,z in tab.items():
    sure=[o for o,m in z if o is not None and m>=SURE[h]]; print("%s: right %d of %d real necks; says nothing on %d; sure on %d, of those right %d"%(h,sum(bool(o) for o,_ in z),len(z),sum(o is None for o,_ in z),len(sure),sum(sure)))
print("not a neck:",len(fake),"| new rejects",sum("law" not in P[k]["new"] or P[k]["new"]["ladder"]<number.NECK for k in fake),"| wrongly sure",[k for k in fake if "law" in P[k]["new"] and P[k]["new"]["ladder"]>=number.NECK and P[k]["new"]["margin"]>=SURE["new"]],"| the old method trusts",[k for k in fake if "law" in P[k]["old"] and P[k]["old"]["margin"]>=SURE["old"]],"| no truth:",rest)
