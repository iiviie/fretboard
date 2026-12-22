"""python run.py 'code' | file.py  -> runs one cell in the notebook (reusing a single cell) and prints its output"""
import sys, json, re, os
from co import ask
c = open(sys.argv[1]).read() if os.path.exists(sys.argv[1]) else sys.argv[1]; wait = int(sys.argv[2]) if len(sys.argv) > 2 else 110; idf = os.path.join(os.path.dirname(os.path.abspath(__file__)), os.environ.get("CELL", "cell"))
if not os.path.exists(idf):
    r = ask({"tool": "add_code_cell", "args": {"cellIndex": 0, "language": "python", "code": c}}); print(r["content"][0][:300]) if r["error"] else None; m = re.search(r'[A-Za-z0-9_-]{8,}', re.sub(r'"?(newCellId|cellId|cell_id|id)"?\s*:?', ' ', r["content"][0])); open(idf, "w").write(m.group(0))
else: r = ask({"tool": "update_cell", "args": {"cellId": open(idf).read(), "content": c}}); print(r["content"][0][:300]) if r["error"] else None
r = ask({"tool": "run_code_cell", "args": {"cellId": open(idf).read()}, "timeout": wait}, wait + 10); t = "\n".join(r["content"])
try:
    o = json.loads(t); o = o.get("outputs", o); print("\n".join("".join(x.get("text", "")) if "text" in x else json.dumps(x.get("data", x))[:3000] for x in o) if isinstance(o, list) else t[:6000])
except Exception: print(t[:6000])
