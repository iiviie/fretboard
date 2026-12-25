"""A tab as sound: plucked strings (Karplus-Strong, one per string, the pitch gliding with the finger) through an overdriven amp.
python play_tab.py TAB OUT.wav --seconds N [--bpm B --first T] [--like GUITAR.flac]
TAB: a written-out tab on a grid of sixteenths, three characters each (data/transcribed/*.txt; what is heard is what stands there, nothing else), or the .json the pipeline writes (data/reels98).
--late BAR:SHARE ...: from this written bar on (counted from 0) notes come so much of a sixteenth after the grid's lines, as the player does; the default is .3 throughout.
--first: when the first written bar starts, seconds. --like: tone (average spectrum) and loudness are matched to this recording, never its notes or timing."""
import re, sys, json, argparse, numpy as np, soundfile as sf, numba
from scipy import signal
SR = 44100; OPEN = (64, 59, 55, 50, 45, 40); hz = lambda m: 440 * 2 ** ((np.asarray(m, float) - 69) / 12)


def read_text(path, bpm=None, first=0., late=((0, .3),)):
    """[(time, string, fret or None, how, held till, vibrato)]: fret None = the finger slides away down the string"""
    s = open(path).read(); bpm = bpm or float(re.search(r"([\d.]+) bpm", s)[1]); st = 15 / bpm; rows = {k: "" for k in "eBGDAE"}; pick = ""; L = s.split("\n")
    for i, l in enumerate(L):
        if not l.startswith("e|"): continue
        up = L[i - 1][2:] if re.fullmatch(r"[ v^s]*", L[i - 1]) and L[i - 1].strip() else ""; bars = len(l[2:].strip("|").split("|")); up = up.ljust(49 * bars); pick += "".join(up[49 * b:49 * b + 48] for b in range(bars))
        for q in L[i:i + 6]: rows[q[0]] += q[2:].replace("|", "")
    n = len(rows["e"]) // 3; E = []; feel = lambda j: [v for b, v in late if j >= 16 * b][-1]; at = lambda j: first + (j + feel(j)) * st
    for si, k in enumerate("eBGDAE"):
        for j in range(n):
            m = re.match(r"([/\\hpx]?)(\d*)", rows[k][3 * j:3 * j + 3]); a, f = m[1], m[2]
            if not a and not f: continue
            e = j + 1
            while e < n and rows[k][3 * e:3 * e + 3] == "~~~": e += 1
            how = "scoop" if a == "x" else {"/": "slide", "\\": "slide", "h": "hammer", "p": "pull"}.get(a, "pick"); held = "~" in rows[k][3 * j:3 * j + 3] or e > j + 1
            E.append([at(j), si, int(f) if f else None, "pick" if how == "slide" and f and pick[3 * j:3 * j + 3].strip() in ("v", "^") else how, at(e) if held else None, held])
    return finish(sorted(E, key=lambda q: q[0]))


def finish(E):
    """a note without an end rings till the next one is played, on whatever string"""
    T = sorted({e[0] for e in E})
    for e in E:
        nxt = next((t for t in T if t > e[0] + .02), e[0] + .6)
        e[4] = min(nxt, e[4]) if e[4] else min(nxt, e[0] + 1.2)
    return E


def read_json(path):
    N = json.load(open(path)); N = N["notes"] if isinstance(N, dict) else N; return [[n["t"], n["string"], n["fret"], n.get("how", "pick"), n.get("off", n["t"] + .25), False, n.get("peak", 0) - n["midi"] if n.get("peak") else 0] for n in sorted(N, key=lambda n: n["t"])]


@numba.njit(cache=True)
def string(freq, kick, keep):
    """one string: a delay line as long as a period, read between its samples; keep: how much is left after a second"""
    n = len(freq); y = np.zeros(n); N = 4096; ring = np.zeros(N); last = 0.
    for i in range(n):
        d = SR / freq[i] - .3; k = int(d); a = d - k; p = i - k; x0, x1, x2, x3 = ring[(p + 1) % N], ring[p % N], ring[(p - 1) % N], ring[(p - 2) % N]
        x = x1 + .5 * a * (x2 - x0 + a * (2 * x0 - 5 * x1 + 4 * x2 - x3 + a * (3 * (x1 - x2) + x3 - x0))); z = .7 * x + .3 * last; last = x; v = kick[i] + z * keep[i] ** (1 / freq[i]); ring[i % N] = v; y[i] = v
    return y


def strings(E, seconds):
    n = int(seconds * SR); out = np.zeros(n); rng = np.random.default_rng(1)
    for s in range(6):
        Q = [e for e in E if e[1] == s]
        if not Q: continue
        p = np.full(n, float(OPEN[s] + (Q[0][2] or 5))); kick = np.zeros(n); keep = np.full(n, 1e-9); now = p[0]
        for j, (t, _, f, how, end, vib, *b) in enumerate(Q):
            i, e = int(t * SR), min(n, int(end * SR)); away = f is None; go = OPEN[s] + (f if not away else max(1, int(now - OPEN[s]) - 5 if how != "scoop" else 4))
            if how == "scoop": now = OPEN[s] + 12.
            ringing = i > 0 and keep[max(0, i - int(.03 * SR))] > 1e-6; w = int((.11 if away or abs(go - now) > 4 else .055) * SR); c = i if how == "scoop" or away else max(0, i - w // 2)
            if how in ("slide", "scoop") and (ringing or how == "scoop"): m = min(n, c + w); p[c:m] = now + (go - now) * (.5 - .5 * np.cos(np.linspace(0, np.pi, m - c))); p[m:] = go
            else: p[i:] = go
            if b and b[0] > 0: m = np.linspace(0, 1, e - i); p[i:e] = go + b[0] * np.sin(np.pi * m) ** 2; p[e:] = go
            if vib and end - t > .5: m = np.arange(e - i) / SR; p[i:e] += .5 * np.clip((m - .3) / .3, 0, 1) * (.5 - .5 * np.cos(2 * np.pi * 4.7 * m))          # up only, as a finger bends a string; rate and depth as on the reel
            keep[i:e] = .5; a = dict(pick=1., scoop=1., hammer=.5, pull=.45, slide=.12 if ringing else .8, bend=1.).get(how, 1.); k = int(SR / hz(go)); burst = signal.lfilter([.45], [1, -.55], rng.uniform(-1, 1, k)); burst = burst - np.roll(burst, max(1, k // 7)); kick[i:i + k] += (a * burst / np.abs(burst).max())[:max(0, n - i)]; now = go
        out += string(hz(p), kick, keep)
    return out


def amp(x, gain=30.):
    sos = lambda *a, **k: signal.butter(*a, fs=SR * 4, output="sos", **k); lev = np.sqrt(signal.sosfiltfilt(signal.butter(1, 4, fs=SR, output="sos"), x ** 2).clip(1e-7)); x = x / (lev + .02) * .12 * np.clip(lev / .004, 0, 1)                  # evens out picked and hammered notes, as high gain does
    u = signal.resample_poly(x, 4, 1); u = signal.sosfilt(sos(2, 130, btype="high"), u); u = np.tanh(gain * u + .15) - np.tanh(.15); u = signal.sosfilt(sos(4, 5200), signal.sosfilt(sos(2, 85, btype="high"), u)); y = signal.resample_poly(u, 1, 4)[:len(x)]
    r = np.random.default_rng(2).normal(size=int(.5 * SR)) * np.exp(-np.arange(int(.5 * SR)) / SR * 14); return y + .02 * signal.fftconvolve(y, r)[:len(y)]


def like(y, wav):
    """tone and loudness of the recording: average spectrum in third octaves, at most 12 dB either way"""
    z, sr = sf.read(wav, dtype="float32", always_2d=True); z = signal.resample_poly(z.mean(1), SR, sr) if sr != SR else z.mean(1); f, A = signal.welch(y, SR, nperseg=4096); _, B = signal.welch(z, SR, nperseg=4096); c = 50 * 2 ** (np.arange(0, 27) / 3); g = []
    for q in c: m = (f > q / 2 ** (1 / 6)) & (f <= q * 2 ** (1 / 6)); m = m if m.any() else np.abs(f - q) == np.abs(f - q).min(); g.append(5 * np.log10((B[m].mean() + 1e-12) / (A[m].mean() + 1e-12)))
    g = np.array(g) - np.median(g); h = signal.firwin2(4097, np.r_[0, c[c < SR / 2], SR / 2] / (SR / 2), 10 ** (np.clip(np.r_[g[0], g[c < SR / 2], g[-1]], -12, 12) / 20)); y = signal.fftconvolve(y, h, "same"); on = lambda v: np.sqrt(np.sort(signal.fftconvolve(v ** 2, np.ones(2205) / 2205, "same"))[int(.4 * len(v)):].mean()); return y * on(z) / on(y)


if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("tab"); a.add_argument("out"); a.add_argument("--seconds", type=float, required=True); a.add_argument("--bpm", type=float); a.add_argument("--first", type=float, default=0.); a.add_argument("--like"); a.add_argument("--late", nargs="+", default=["0:.3"]); a = a.parse_args()
    E = read_json(a.tab) if a.tab.endswith(".json") else read_text(a.tab, a.bpm, a.first, [tuple(map(float, q.split(":"))) for q in a.late]); y = amp(strings(E, a.seconds)); y = like(y, a.like) if a.like else y / np.abs(y).max() * .7; sf.write(a.out, np.clip(y, -1, 1).astype("float32"), SR); print(len(E), "notes, %.1f s" % a.seconds, "peak %.2f" % np.abs(y).max())
