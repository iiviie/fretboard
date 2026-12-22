import base64, sys, hashlib
from co import ask
import os, subprocess
f, dst = sys.argv[1], sys.argv[2]; b = open(f, "rb").read(); s = base64.b64encode(b).decode(); n = 1_500_000; H = os.path.dirname(os.path.abspath(__file__)); cid = open(os.path.join(H, "cell")).read()
def cell(c):
    r = ask({"tool": "update_cell", "args": {"cellId": cid, "content": c}}); r2 = ask({"tool": "run_code_cell", "args": {"cellId": cid}, "timeout": 100}); return r["error"], r2["error"], r2["content"][0][:200] if r2["content"] else ""
for i in range(0, len(s), n):
    o = cell(f'open("/content/up.b64","{"w" if i == 0 else "a"}").write("{s[i:i+n]}");'); print(i // n, o[0], o[1], end=" | ", flush=True)
print(cell(f'import base64,hashlib;b=base64.b64decode(open("/content/up.b64").read());open("{dst}","wb").write(b);print(len(b),hashlib.md5(b).hexdigest())')); print(len(b), hashlib.md5(b).hexdigest())
