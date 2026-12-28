"""python arrive.py WEIGHTS WEIGHTS_JSON TAR_SHA256 DRAFT HOW [CORES]
Waits until the notebook runs on a machine with at least CORES processors, sets it up as second bench (many.sh, our networks), checks that a clip
can be read there, and only then puts HOW, the note that tells everybody it may be used. Ends with 0 when all is ready."""
import hashlib, json, os, re, sys, time
import cjob

weights, listed, known, draft, how, *least = sys.argv[1:]
least = int(least[0]) if least else 8


def tell(*what):
    print(time.strftime("%H:%M:%S"), *what, flush=True)


def tried(code, wait=120):
    try:
        return cjob.cell(code, wait)
    except (SystemExit, Exception) as problem:  # the page may be gone for a while, or the machine is being changed
        return f"no answer: {type(problem).__name__} {str(problem)[:120]}"


if os.path.exists(how):
    os.unlink(how)
last = None
while True:
    found = re.search(r"CORES (\d+)", said := tried('import os;print("CORES",os.cpu_count())'))
    now = int(found.group(1)) if found else said[:100]
    if now != last:
        tell("machine:", now)
        last = now
    if found and now >= least:
        break
    time.sleep(45)
there = tried('import os;print("SET UP" if "READY" in (open("/content/many.log").read() if os.path.exists("/content/many.log") else "") else "NEW")')
names = json.load(open(listed))["files"]
sizes = tried("import os;" + ";".join(f'print("{f}",os.path.getsize("/content/weights/{f}") if os.path.exists("/content/weights/{f}") else 0)' for f in names))
if "SET UP" in there and all(f"{f} {v['bytes']}" in sizes for f, v in names.items()):  # the same machine after a lost connection
    os.replace(draft + ".ready", how) if os.path.exists(draft + ".ready") else open(how, "w").write(open(draft).read())
    tell("the same machine again, nothing to set up: ALL READY")
    sys.exit(0)
for f in ("many.sh", "seal.py"):
    cjob.send(open(f, "rb").read(), "/content/" + f)
cjob.cell(f'import subprocess;subprocess.Popen("bash many.sh {known} > many.log 2>&1",shell=True,cwd="/content",start_new_session=True);print("ok")')
for f, v in names.items():
    body = open(os.path.join(weights, f), "rb").read()
    if hashlib.sha256(body).hexdigest() != v["sha256"]:
        sys.exit(f"{f} is not the network the program expects")
    cjob.send(body, "/content/weights/" + f)
    tell(f)
while "READY" not in (said := tried("!cat /content/many.log")):
    if "FAILED" in said:
        sys.exit(said)
    time.sleep(15)
tell(said)
note = open(draft).read()
open(how + ".part", "w").write(note + f"\nReady since {time.strftime('%H:%M')} with {now} cores.\n")
os.rename(how + ".part", how)
tell("ALL READY")
