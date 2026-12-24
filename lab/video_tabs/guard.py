"""Run a job and end it when it and its children take more memory than allowed.   python guard.py [--gb 5] -- CMD...
Counts what macOS calls the footprint (with compressed and swapped pages: resident memory alone looked harmless while one job held 47 GB). Exit code 9 when it had to step in."""
import sys, re, time, signal, subprocess


def tree(pid):
    o = [pid]
    for p in o: o += [int(x) for x in subprocess.run(["pgrep", "-P", str(p)], capture_output=True, text=True).stdout.split()]
    return o


def footprint(pids):
    """GB, all of them together"""
    n = 0.
    for p in pids:
        m = re.search(r"Footprint:\s*([\d.]+)\s*([KMG])B", subprocess.run(["footprint", "-p", str(p)], capture_output=True, text=True).stdout); n += float(m[1]) * dict(K=1e-6, M=1e-3, G=1.)[m[2]] if m else 0.
    return n


if __name__ == "__main__":
    a = sys.argv[1:]; cut = a.index("--"); gb = float(a[a.index("--gb") + 1]) if "--gb" in a[:cut] else 5.; p = subprocess.Popen(a[cut + 1:]); top = 0.
    signal.signal(signal.SIGTERM, lambda *_: ([subprocess.run(["kill", str(q)]) for q in reversed(tree(p.pid))], sys.exit(143)))
    while p.poll() is None:
        time.sleep(3); f = footprint(tree(p.pid)); top = max(top, f)
        if f > gb:
            print(f"[guard] {f:.1f} GB, over {gb:g}: ended", flush=True)
            for q in reversed(tree(p.pid)): subprocess.run(["kill", "-9", str(q)])
            p.wait(); sys.exit(9)
    print(f"[guard] most memory: {top:.1f} GB", flush=True); sys.exit(p.returncode)
