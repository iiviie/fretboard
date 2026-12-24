"""A blind test of the finished pipeline's fret numbers on reels nobody has read: its answers are written down first, then sheets are drawn for two readers who do not see them.
python blind_kit.py freeze TAG       answers of data/reels98 for every camera of a reel without truth     data/judge/blind_<TAG>.json
python blind_kit.py sheets TAG       data/blind/<reel>_<camera>.jpg + .json (letters on wires)
python blind_kit.py score TAG RESULT.json...      the readers' answers against ours"""
import sys,json,pickle,subprocess,hashlib,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np
from video_tabs import watch,count; from video_tabs.notes import DATA; from neck_kit import name; from neck_kit2 import wires,sheet
B=DATA/"blind"; T=json.loads((DATA/"necks/truth.json").read_text()); READ={k.rsplit("_",1)[0] for k in T}; KNOWN={k.rsplit("_",1)[0] for k,v in T.items() if v.get("frets")}
def freeze(tag):
    """x1: reels never read. again: reels whose earlier sheet gave no truth, for the study then had followed something else"""
    o={}
    for f in sorted((DATA/"reels98").glob("*.json")):
        i=json.loads(f.read_text())["info"]
        if (i["id"] in READ) if tag!="again" else (i["id"] not in READ-KNOWN): continue
        seen=pickle.load(open(DATA/f"seen3/{i['id']}.pkl","rb"))[1]; C={c["camera"]:c for c in i["cameras"]}
        for c in sorted(range(len(seen)),key=lambda c:-len(seen[c][0]))[:2]: o[f"{i['id']}_{c}"]=C.get(c,dict(silent=True))      # its two longest cameras
    s=json.dumps(o,sort_keys=True); (DATA/f"judge/blind_{tag}.json").write_text(json.dumps(dict(commit=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip(),sha=hashlib.sha256(s.encode()).hexdigest(),necks=o),indent=1)); print(len(o),"necks of",len({k.rsplit("_",1)[0] for k in o}),"reels; numbered",sum("law" in c for c in o.values()),"sure",sum(bool(c.get("sure")) for c in o.values()),"| sha",hashlib.sha256(s.encode()).hexdigest()[:16])
def sheets(tag):
    B.mkdir(exist_ok=True); by={}
    for k in json.loads((DATA/f"judge/blind_{tag}.json").read_text())["necks"]: r,c=k.rsplit("_",1); by.setdefault(r,[]).append(int(c))
    for r,C in by.items():
        if all((B/f"{r}_{c}.json").exists() for c in C): continue
        try:
            F=watch.frames(DATA/f"reels/{r}.mp4"); y0,y1,x0,x1=watch.picture_box(F); F=F[:,y0:y1,x0:x1]; seen=pickle.load(open(DATA/f"seen3/{r}.pkl","rb"))[1]
            for c in C: idx,d=seen[c]; w,lean=wires(d["sharp"]); cv2.imwrite(str(B/f"{r}_{c}.jpg"),sheet(watch.take(F,idx),d,w,lean),[cv2.IMWRITE_JPEG_QUALITY,86]); (B/f"{r}_{c}.json").write_text(json.dumps(dict(id=r,camera=c,frames=len(idx),wires={name(j):int(x) for j,x in enumerate(w)}))); print(r,c,len(w),"wires",flush=True)
        except Exception as e: print(r,"failed",type(e).__name__,e,flush=True)
def off(law,k,fr):
    """(middle, worst) difference in frets between a law and the letters' frets"""
    from video_tabs import frets; w=json.loads((B/f"{k}.json").read_text())["wires"]; L=[l for l in fr if l in w]; e=np.array([float(frets.inverse(law,np.array([w[l]],float))[0])-fr[l] for l in L]); return float(np.median(e)),float(np.abs(e-np.median(e)).max())
def score(tag,files):
    P=json.loads((DATA/f"judge/blind_{tag}.json").read_text())["necks"]; A={}
    for p in files:
        d=json.load(open(p)); d=d.get("result",d) if isinstance(d,dict) else d
        for r in d:
            for s in r["sheets"]: A.setdefault(s["sheet"],{})[r["who"]]=s
    R=[]
    for k in P:
        q=list(A.get(k,{}).values()); v=[{a["letter"]:a["fret"] for a in s["anchors"]} for s in q]; both=[x for x in v[0] if x in v[1]] if len(v)==2 else []; clash=[x for x in both if v[0][x]!=v[1][x]]; sure=len(v)==2 and len(both)>=2 and not clash and all(s["confidence"] in("certain","likely") for s in q)
        if not sure: R.append((k,"no truth",None,P[k])); print("%-15s no truth: %s %s"%(k,[s["confidence"] for s in q],"clash %d of %d"%(len(clash),len(both)) if both else "")); continue
        if "law" not in P[k]: R.append((k,"silent",None,P[k])); print("%-15s silent"%k); continue
        a,b=off(P[k]["law"],k,{**v[1],**v[0]}); ok=abs(a)<.7 and b<.9; R.append((k,"right" if ok else "wrong",a,P[k])); print("%-15s %s off %+.1f spread %.1f chance %.2f %s"%(k,"right" if ok else "WRONG",a,b,P[k]["chance"],"sure" if P[k]["sure"] else ""))
    n=lambda *w:sum(r[1] in w for r in R); s=[r for r in R if r[3].get("sure") and r[1] in("right","wrong")]; print("necks with truth %d: right %d, wrong %d, silent %d | sure on %d, right on %d | no truth %d"%(n("right","wrong","silent"),n("right"),n("wrong"),n("silent"),len(s),sum(r[1]=="right" for r in s),n("no truth")))
if __name__=="__main__": {"freeze":lambda:freeze(sys.argv[2]),"sheets":lambda:sheets(sys.argv[2]),"score":lambda:score(sys.argv[2],sys.argv[3:])}[sys.argv[1]]()
