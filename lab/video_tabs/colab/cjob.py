"""Work on the Colab machine from several worktrees at once. PUBLIC data only: see `allowed`.

  python cjob.py push NAME WORKTREE        the files git knows of a worktree -> /content/jobs/NAME (again after a change)
  python cjob.py put NAME FILE [AS]        one more file of ours, e.g. weights or a list
  python cjob.py run NAME 'COMMAND' [TAG]  starts it there in the background, in /content/jobs/NAME; log: TAG.log (default: job)
  python cjob.py log NAME [TAG] [LINES]    its last lines, and whether it still runs or how it ended
  python cjob.py wait NAME [TAG]           until it has ended (asks once a minute), then its last lines; exit code 1 if it failed
  python cjob.py get NAME FILE [HERE]      brings a result back
  python cjob.py stop NAME [TAG]
  python cjob.py machine                   cores, memory, disk, what runs

One notebook cell serves everybody, one after the other (a lock); each call takes seconds."""
import base64, fcntl, hashlib, io, json, os, re, subprocess, sys, tarfile, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from co import ask

CELL, LOCK, PIECE = os.path.join(HERE, "cell_jobs"), os.path.join(HERE, "cell_jobs.lock"), 1_500_000
OURS = {".py", ".sh", ".txt", ".md", ".json", ".toml", ".lock", ".cfg", ".csv", ".yml", ".css", ".html", ".js", ".onnx", ".pt", ".npz"}
WEIGHTS = {".onnx", ".pt", ".npz"}
TAUGHT_ON_REELS = re.compile(r"side|reel|film", re.I)  # networks taught on the owner's videos, and anything named after them


def allowed(name: str, body: bytes) -> str:
    """Why this file may not leave the Mac; "" when it may."""
    end = os.path.splitext(name)[1].lower()
    if end not in OURS and os.path.basename(name) not in ("LICENSE", ".gitignore", "Dockerfile"):
        return f"{end or 'no ending'}: only code, lists and our own weights go there"
    if end in WEIGHTS and TAUGHT_ON_REELS.search(os.path.basename(name)):
        return "these weights may have been taught on private videos"
    if end not in WEIGHTS and private() and any(i in body for i in private()):
        return "it names a private video"
    return ""


_ids: list[bytes] | None = None


def private() -> list[bytes]:
    """The names of the videos that stay here: one a line in the file PRIVATE_IDS, which is not in git."""
    global _ids
    if _ids is None:
        path = os.environ.get("PRIVATE_IDS", "")
        if not os.path.exists(path):
            sys.exit("PRIVATE_IDS must name the list of private videos: without it nothing can be checked, so nothing is sent")
        _ids = [line.strip().encode() for line in open(path) if len(line.strip()) >= 6]
        if len(_ids) < 90:
            sys.exit("the list of private videos looks too short: nothing is sent")
    return _ids


def cell(code: str, wait: int = 120) -> str:
    """Runs this in the notebook and gives back what it printed."""
    with open(LOCK, "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not os.path.exists(CELL):
            r = ask({"tool": "add_code_cell", "args": {"cellIndex": 0, "language": "python", "code": "print(1)"}})
            found = re.search(r"[A-Za-z0-9_-]{8,}", re.sub(r'"?(newCellId|cellId|cell_id|id)"?\s*:?', " ", r["content"][0]))
            open(CELL, "w").write(found.group(0))
        which = open(CELL).read()
        r = ask({"tool": "update_cell", "args": {"cellId": which, "content": code}})
        if r["error"] and "No cell was found" in r["content"][0]:
            os.unlink(CELL)  # the page was opened anew: the next call makes its own cell
        if r["error"]:
            sys.exit(f"the notebook says: {r['content'][0][:300]}")
        r = ask({"tool": "run_code_cell", "args": {"cellId": which}, "timeout": wait}, wait + 30)
    text = "\n".join(r["content"])
    try:
        out = json.loads(text)
        out = out.get("outputs", out)
        return "\n".join("".join(x["text"]) if "text" in x else "\n".join(x.get("traceback", [])) or json.dumps(x)[:2000] for x in out)
    except (ValueError, AttributeError, TypeError, KeyError):
        return text


TRANSIT, BIG = "iiviie/video2tab", 1_500_000


def carry(body: bytes, there: str) -> None:
    """A big file goes round the page: into a draft release of our PRIVATE repository, from where the machine fetches it by an address that dies
    within minutes; then it is deleted. (Through the cell the page grew to 5 GB, broke, and took the machine and all its files with it.)"""
    def gh(*a: str, **k) -> str:
        r = subprocess.run(["gh", "api", *a], capture_output=True, **k)
        if r.returncode:
            sys.exit(f"GitHub says: {r.stderr.decode()[:300]}")
        return r.stdout.decode()

    if json.loads(gh(f"repos/{TRANSIT}"))["private"] is not True:
        sys.exit(f"{TRANSIT} is not private: nothing is sent")
    with open(LOCK + ".release", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        drafts = [r["id"] for r in json.loads(gh(f"repos/{TRANSIT}/releases?per_page=100")) if r["draft"] and r["tag_name"] == "colab-transit"]
        at = drafts[0] if drafts else json.loads(gh(f"repos/{TRANSIT}/releases", "-f", "tag_name=colab-transit", "-f", "name=On the way to Colab", "-F", "draft=true"))["id"]
    right = hashlib.sha256(body).hexdigest()
    with tempfile.NamedTemporaryFile() as f:  # from a file: GitHub wants the length beforehand
        f.write(body), f.flush()
        asset = json.loads(gh("-X", "POST", "-H", "Content-Type: application/octet-stream", "--input", f.name,
                              f"https://uploads.github.com/repos/{TRANSIT}/releases/{at}/assets?name={os.urandom(8).hex()}.bin"))["id"]
    try:
        token = subprocess.run(["gh", "auth", "token"], check=True, capture_output=True, text=True).stdout.strip()
        for tries in range(3):
            url = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{redirect_url}", "-H", "Accept: application/octet-stream", "-H", "@-",
                                  f"https://api.github.com/repos/{TRANSIT}/releases/assets/{asset}"],
                                 input=f"Authorization: Bearer {token}", check=True, capture_output=True, text=True).stdout
            if not url.startswith("https://"):
                sys.exit("GitHub gave no address for the file")
            said = cell(f'import urllib.request,hashlib,os\nos.makedirs(os.path.dirname("{there}"),exist_ok=True)\n'
                        f'b=urllib.request.urlopen({url!r},timeout=300).read();open("{there}","wb").write(b);print("GOT",hashlib.sha256(b).hexdigest())', 400)
            if right in said:
                cell('print("arrived")')  # the address does not stay in the notebook
                return
            time.sleep(3)
        sys.exit("it did not arrive whole: " + re.sub(r"https://\S+", "(address)", said)[:300])
    finally:
        gh("-X", "DELETE", f"repos/{TRANSIT}/releases/assets/{asset}")


def send(body: bytes, there: str) -> None:
    """Small things in pieces through the cell, each checked and sent again when it came damaged; big ones by `carry`."""
    if len(body) > BIG:
        return carry(body, there)
    text = base64.b64encode(body).decode()
    part = f"/content/up_{os.getpid()}"
    pieces = [text[i:i + PIECE] for i in range(0, len(text), PIECE)] or [""]
    for k, piece in enumerate(pieces):
        right = hashlib.sha256(piece.encode()).hexdigest()
        for tries in range(5):
            said = cell(f'import hashlib;t="{piece}";open("{part}.{k}","w").write(t);print("GOT",hashlib.sha256(t.encode()).hexdigest())')
            if right in said:
                break
            print(f"(piece {k + 1} again: {said[:80]!r})", end=" ", flush=True, file=sys.stderr)
            time.sleep(2 * tries)
        else:
            sys.exit(f"piece {k + 1} of {len(pieces)} does not arrive: {said[:300]}")
        print(f"{100 * (k + 1) // len(pieces)} %", end=" ", flush=True, file=sys.stderr)
    said = cell(
        f'import base64,hashlib,os\nn=[f"{part}.{{k}}" for k in range({len(pieces)})];b=base64.b64decode("".join(open(f).read() for f in n))\n'
        f'os.makedirs(os.path.dirname("{there}"),exist_ok=True);open("{there}","wb").write(b);[os.unlink(f) for f in n];print(hashlib.sha256(b).hexdigest())'
    )
    if hashlib.sha256(body).hexdigest() not in said:
        sys.exit(f"it did not arrive whole: {said[:300]}")


def push(name: str, tree: str) -> None:
    files = subprocess.run(["git", "-C", tree, "ls-files", "-z"], check=True, capture_output=True).stdout.decode().split("\0")
    packed, left = io.BytesIO(), []
    with tarfile.open(fileobj=packed, mode="w:gz") as tar:
        for f in filter(None, files):
            path = os.path.join(tree, f)
            if not os.path.isfile(path) or os.path.islink(path):
                continue
            body = open(path, "rb").read()
            if why := allowed(f, body):
                left.append(f"{f} ({why})")
                continue
            entry = tarfile.TarInfo(f)
            entry.size, entry.mode = len(body), 0o755 if os.access(path, os.X_OK) else 0o644
            tar.addfile(entry, io.BytesIO(body))
    send(packed.getvalue(), f"/content/jobs/{name}.tgz")
    print(cell(f"!mkdir -p /content/jobs/{name} && tar xzf /content/jobs/{name}.tgz -C /content/jobs/{name} && ls /content/jobs/{name}"))
    if left:
        print("left here:", *left, sep="\n  ")


def put(name: str, file: str, there: str | None = None) -> None:
    body = open(file, "rb").read()
    if why := allowed(file, body):
        sys.exit(f"{file} stays here: {why}")
    there = there or os.path.basename(file)
    send(body, there if there.startswith("/") else f"/content/jobs/{name}/{there}")
    print("sent")


def run(name: str, command: str, tag: str = "job") -> None:
    script = base64.b64encode(command.encode()).decode()
    at = f"/content/jobs/{name}"
    print(cell(
        "import subprocess,base64,os\n"
        f'os.makedirs("{at}",exist_ok=True);open("{at}/{tag}.sh","wb").write(base64.b64decode("{script}")+b"\\n")\n'
        f'if os.path.exists("{at}/{tag}.end"): os.unlink("{at}/{tag}.end")\n'
        f'p=subprocess.Popen("bash {tag}.sh > {tag}.log 2>&1; echo $? > {tag}.end",shell=True,cwd="{at}",start_new_session=True,'
        f'env=dict(os.environ,PYTHONPATH="{at}/src:/content/bench",VIDEO2TAB_WEIGHTS="/content/weights"))\n'
        f'open("{at}/{tag}.pid","w").write(str(p.pid));print("started",p.pid)'
    ))


def state(name: str, tag: str = "job", lines: str = "15") -> str:
    at = f"/content/jobs/{name}/{tag}"
    return cell(
        "import os,subprocess\n"
        f'end=open("{at}.end").read().strip() if os.path.exists("{at}.end") else None\n'
        f'print(subprocess.run(["tail","-n","{int(lines)}","{at}.log"],capture_output=True,text=True).stdout)\n'
        'print("STILL RUNNING" if end is None else f"ENDED {end}")'
    )


def wait(name: str, tag: str = "job") -> None:
    while "STILL RUNNING" in (said := state(name, tag)):
        time.sleep(60)
    print(said)
    sys.exit(0 if "ENDED 0" in said else 1)


def get(name: str, file: str, here: str | None = None) -> None:
    there, got = file if file.startswith("/") else f"/content/jobs/{name}/{file}", b""
    size = int(re.search(r"SIZE (\d+)", cell(f'import os;print("SIZE",os.path.getsize("{there}"))')).group(1))
    while len(got) < size:
        text = cell(f'import base64;f=open("{there}","rb");f.seek({len(got)});print("<"+base64.b64encode(f.read(900000)).decode()+">")')
        got += base64.b64decode(re.search(r"<([A-Za-z0-9+/=]*)>", text).group(1))
    if hashlib.sha256(got).hexdigest() not in cell(f'import hashlib;print(hashlib.sha256(open("{there}","rb").read()).hexdigest())'):
        sys.exit("it did not arrive whole")
    open(here or os.path.basename(file), "wb").write(got)
    print(len(got), "bytes ->", here or os.path.basename(file))


def stop(name: str, tag: str = "job") -> None:
    print(cell(f'import os,signal;os.killpg(int(open("/content/jobs/{name}/{tag}.pid").read()),signal.SIGTERM);print("stopped")'))


def machine() -> None:
    print(cell("!nproc; free -g | head -2; df -h /content | tail -1; ps -eo pid,etime,pcpu,args --sort=-pcpu | grep -v ipykernel | head -8"))


if __name__ == "__main__":
    todo = dict(push=push, put=put, run=run, wait=wait, get=get, stop=stop, machine=machine, log=lambda *a: print(state(*a)))
    if len(sys.argv) < 2 or sys.argv[1] not in todo:
        sys.exit(__doc__)
    todo[sys.argv[1]](*sys.argv[2:])
