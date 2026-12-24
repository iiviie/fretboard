"""A page to check the pipeline's tabs against the reels, by ear and eye. Runs on this computer only.   python check.py [PORT]   then open http://localhost:5195
What is corrected is saved as it is typed: data/checked/<reel>.json (done: the person said the whole reel is right now; gone: not played; fixed: changed or added by hand).   python check.py score   compares the pipeline's tabs with the reels that are done"""
import sys,json,re,glob; from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer; from pathlib import Path
H=Path(__file__).parent; D=H/"data"; C=D/"checked"
SHORT=json.loads((D/"private.json").read_text()).get("check",[]) if (D/"private.json").exists() else []      # the reels to check, named only on the machine that has them: 10 to 20 s, 25 to 75 notes, from the least to the most sure of itself
GOOD=re.compile(r"[\w-]{5,20}")
def tab(k):
    d=json.loads((D/f"reels98/{k}.json").read_text()); f=C/f"{k}.json"; c=json.loads(f.read_text()) if f.exists() else None; return d["info"],(c["notes"] if c else d["notes"]),bool(c and c.get("done"))
def shift(name): return [-1]*6 if name.startswith("half") else [0]*5+[-2] if name.startswith("drop D") else [0]*6
class Page(BaseHTTPRequestHandler):
    def log_message(s,*a): pass
    def give(s,body,kind="application/json",code=200,**h):
        s.send_response(code); s.send_header("Content-Type",kind); s.send_header("Content-Length",str(len(body))); s.send_header("Cache-Control","no-store"); [s.send_header(k.replace("_","-"),v) for k,v in h.items()]; s.end_headers(); s.wfile.write(body)
    def mine(s): return (s.headers.get("Host") or "").split(":")[0] in("localhost","127.0.0.1")          # no other site may talk to this page through the browser
    def do_GET(s):
        p=s.path.split("?")[0].strip("/")
        if not s.mine(): return s.give(b"",code=403)
        if p=="": return s.give((H/"check.html").read_bytes(),"text/html; charset=utf-8")
        if p=="list": return s.give(json.dumps([dict(id=k,notes=len(n),done=d,caption=i["caption"]) for k in SHORT for i,n,d in [tab(k)]]).encode())
        what,_,k=p.partition("/")
        if not GOOD.fullmatch(k) or not (D/f"reels98/{k}.json").exists(): return s.give(b"",code=404)
        if what=="reel": i,n,d=tab(k); return s.give(json.dumps(dict(notes=n,tuning="" if i["tuning"].startswith("standard") else i["tuning"],shift=shift(i["tuning"]),length=max([x["off"] for x in n]+[1])+2)).encode())
        if what!="video": return s.give(b"",code=404)
        f=D/f"reels/{k}.mp4"; size=f.stat().st_size; m=re.fullmatch(r"bytes=(\d*)-(\d*)",s.headers.get("Range") or "")      # browsers seek by asking for parts
        a,b=(int(m[1]) if m[1] else max(0,size-int(m[2] or 0)),min(size-1,int(m[2])) if m[1] and m[2] else size-1) if m and (m[1] or m[2]) else (0,size-1)
        if a>b: return s.give(b"",code=416,Content_Range=f"bytes */{size}")
        with open(f,"rb") as h: h.seek(a); body=h.read(b-a+1)
        try: s.give(body,"video/mp4",206 if m else 200,Accept_Ranges="bytes",**({"Content_Range":f"bytes {a}-{b}/{size}"} if m else {}))
        except (BrokenPipeError,ConnectionResetError): pass
    def do_POST(s):
        n=int(s.headers.get("Content-Length") or 0)
        if not s.mine() or s.path!="/save" or not 0<n<2_000_000 or "json" not in (s.headers.get("Content-Type") or ""): return s.give(b"",code=403)
        d=json.loads(s.rfile.read(n))
        if d.get("id") not in SHORT or not all(0<=x["string"]<6 and 0<=x["fret"]<=24 for x in d["notes"]): return s.give(b"",code=400)
        C.mkdir(exist_ok=True); f=C/f"{d['id']}.json"; t=f.with_suffix(".part"); t.write_text(json.dumps(dict(id=d["id"],done=bool(d["done"]),notes=d["notes"]))); t.rename(f); s.give(b"{}")
def score():
    from video_tabs.notes import note,match; import numpy as np; R=[]
    for f in sorted(glob.glob(str(C/"*.json"))):
        c=json.loads(Path(f).read_text())
        if not c["done"]: continue
        i=json.loads((D/f"reels98/{c['id']}.json").read_text()); E=[dict(x) for x in i["notes"]]; t=shift(i["info"]["tuning"]); T=[dict(note(x["t"],x["off"],x["string"],x["fret"]),midi=[64,59,55,50,45,40][x["string"]]+t[x["string"]]+x["fret"]) for x in c["notes"] if not x.get("gone")]; F=lambda by:2*len(match(T,E,tol=.06,by=by))/max(1,len(T)+len(E)); r=(F(None),F(lambda a,b:a["string"]==b["string"] and a["fret"]==b["fret"])); R.append(r); print("%-14s %3d notes checked: notes %.3f tab %.3f (expected %.2f, frets %s)"%(c["id"],len(T),*r,i["info"]["expects"],i["info"]["frets"]))
    print("mean of %d reels: notes %.3f tab %.3f"%(len(R),*np.mean(R,0)) if R else "no reel is marked as checked yet")
if __name__=="__main__":
    if sys.argv[1:]==["score"]: score()
    else: P=int(sys.argv[1]) if len(sys.argv)>1 else 5195; print(f"http://localhost:{P}",flush=True); ThreadingHTTPServer(("127.0.0.1",P),Page).serve_forever()
