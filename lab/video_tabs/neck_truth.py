"""Merge the readers' answers (two AI agents working apart) into data/necks/truth.json.   python neck_truth.py RESULT.json...
Kept: letters both readers give the same number, or one reader alone where the other is silent and they agree on the rest."""
import sys,json; from video_tabs.notes import DATA
f=DATA/"necks/truth.json"; T=json.loads(f.read_text()) if f.exists() else {}
for p in sys.argv[1:]:
    d=json.load(open(p)); d=d.get("result",d) if isinstance(d,dict) else d; A={}
    for r in d:
        for s in r["sheets"]: A.setdefault(s["sheet"],{})[r["who"]]=s
    for k,q in A.items():
        v=[{a["letter"]:a["fret"] for a in s["anchors"]} for s in q.values()]; c=[s["confidence"] for s in q.values()]; both=[x for x in v[0] if len(v)>1 and x in v[1]]; clash=[(x,v[0][x],v[1][x]) for x in both if v[0][x]!=v[1][x]]
        fr={**(v[1] if len(v)>1 else {}),**v[0]}; ok=len(v)>1 and len(both)>=2 and not clash and all(x in("certain","likely") for x in c)
        T[k]=dict(frets=fr if ok else {},neck=not all(s.get("is_neck") is False for s in q.values()),agree=len(both),clash=clash,confidence=c,rises=[s["rises"] for s in q.values()],note="" if ok else " / ".join(s["why"][:130] for s in q.values())); print(k,"OK " if ok else "-- ",len(both),"agree",clash,c,"" if ok else T[k]["note"][:200])
f.write_text(json.dumps(T,indent=1)); print(sum(bool(t["frets"]) for t in T.values()),"of",len(T),"with truth")
