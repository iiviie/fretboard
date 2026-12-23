"""python raw.py /content/path local : copy one file home, checksum compared"""
import sys, os, json, base64, hashlib, re
from co import ask
H = os.path.dirname(os.path.abspath(__file__)); cid = open(os.path.join(H, os.environ.get("CELL", "cell2"))).read()
def cell(c):
    ask({"tool": "update_cell", "args": {"cellId": cid, "content": c}}); r = ask({"tool": "run_code_cell", "args": {"cellId": cid}, "timeout": 100}); return "".join("".join(x.get("text", "")) for x in json.loads(r["content"][0])["outputs"])
i = cell(f"import base64,hashlib;B=open('{sys.argv[1]}','rb').read();S=base64.b64encode(B).decode();print(len(B),len(S),hashlib.md5(B).hexdigest())").split(); s = ""
while len(s) < int(i[1]): s += re.sub(r"\s", "", cell(f"print(S[{len(s)}:{len(s) + 2_000_000}])"))
b = base64.b64decode(s); assert hashlib.md5(b).hexdigest() == i[2]; open(sys.argv[2], "wb").write(b); print(sys.argv[2], len(b), "bytes, checksum fine")
