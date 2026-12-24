"""The tuning rule on labelled pieces, tuned anew: every note keeps its string and fret, only its pitch moves. GuitarSet and EGDB's training pieces, cuts of 30 s, fingered without picture and without the strings' sound.
python exp_tuning.py"""
import sys,json,zipfile,collections,numpy as np; from pathlib import Path; from concurrent.futures import ProcessPoolExecutor
from video_tabs import tuning,finger; from video_tabs.notes import OPEN; import egdb
SETS={None:(0,)*6,**dict(tuning.KNOWN.values()),"a whole step down (D G C F A d)":(-2,)*6}
def pieces():
    z=zipfile.ZipFile(Path.home()/"datasets/guitarset/annotation.zip")
    for n in sorted(z.namelist()):
        if not n.endswith(".jams") or "MACOSX" in n: continue
        o=[]
        for a in json.loads(z.read(n))["annotations"]:
            if a["namespace"]!="note_midi": continue
            s=5-int(a["annotation_metadata"]["data_source"]); d=a["data"]; d=d if isinstance(d,list) else [dict(time=t,value=v) for t,v in zip(d["time"],d["value"])]; o+=[(q["time"],s,int(round(q["value"]))-OPEN[s]) for q in d]
        yield "guitarset",Path(n).stem,sorted(x for x in o if 0<=x[2]<=22)
    for i in range(1,241):
        if i%10 and egdb.whole(i): yield "egdb",str(i),[(float(t),int(s),int(m)-OPEN[int(s)]) for t,_,s,m,_ in egdb.label(i)]
def one(p):
    g,k,N=p; t0=N[len(N)//4][0] if N else 0; N=[x for x in N if t0<=x[0]<t0+30]; o=[]
    if len(N)<20: return o
    for name,t in SETS.items():
        ns=[dict(t=a,midi=OPEN[s]+f+t[s],s=s,f=f) for a,s,f in N]; got,tt=tuning.guess(ns); r={}
        for w,u in (("standard",(0,)*6),("rule",tt)):
            finger.TUNE[:]=u; e=finger.assign([dict(t=n["t"],midi=n["midi"]) for n in ns]); finger.TUNE[:]=(0,)*6; r[w]=np.mean([a.get("string")==n["s"] and a.get("fret")==n["f"] for a,n in zip(e,ns)])
        o.append((g,name,got,got is not None,r["standard"],r["rule"]))
    return o
if __name__=="__main__":
    with ProcessPoolExecutor(2) as ex: R=[x for o in ex.map(one,list(pieces()),chunksize=8) for x in o]
    for g in ("guitarset","egdb"):
        for name in SETS:
            q=[x for x in R if x[0]==g and x[1]==name]; p=[x for x in q if x[3]]; print("%-10s %-40s %3d cuts | below low E on %3d: tuning named right on %3d, %s | string and fret right: taken for standard %.2f, by the rule %.2f; where there is proof %.2f -> %.2f"%(g,name or "standard",len(q),len(p),sum(x[2]==name for x in p),dict(collections.Counter((x[2] or "standard")[:10] for x in p if x[2]!=name)),np.mean([x[4] for x in q]),np.mean([x[5] for x in q]),np.mean([x[4] for x in p] or [np.nan]),np.mean([x[5] for x in p] or [np.nan])))
