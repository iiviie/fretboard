"""Cut Guitar-TECHS' direct-input recordings into single notes of real strings: data/strings.npz.   python make_strings.py"""
import zipfile, io, mido, numpy as np, soundfile as sf
from pathlib import Path
from scipy.signal import resample_poly
from video_tabs.notes import DATA, NAMES, OPEN
FS = 44100; Z = Path.home() / "datasets/guitar-techs"
KINDS = dict(PalmMute="pm", SingleNotes="open", singlenotes="open", Vibrato="vib", PinchHarmonics="pinch")


def labels(f):
    m = mido.MidiFile(file=f); tempo = [x.tempo for t in m.tracks for x in t if x.type == "set_tempo"]; tp = tempo[0] if tempo else 500000; o = []
    for t in m.tracks:
        if t.name not in list(NAMES): continue
        s, now, on = NAMES.index(t.name), 0, {}
        for x in t:
            now += x.time
            if x.type == "note_on" and x.velocity > 0: on[x.note] = (now, x.velocity)
            elif x.type in ("note_off", "note_on") and x.note in on: a, v = on.pop(x.note); o.append((mido.tick2second(a, m.ticks_per_beat, tp), mido.tick2second(now, m.ticks_per_beat, tp), s, x.note, v))
    return sorted(o)


def pitch(y, m):
    """sounding pitch near m (MIDI, float) by the best comb of partials in a long spectrum; nan if unclear"""
    n = 1 << 16; S = np.abs(np.fft.rfft(y[:n] * np.hanning(min(len(y), n)), n)); c = np.arange(m - .9, m + .9, .02); f = 440 * 2 ** ((c - 69) / 12); q = np.zeros(len(c))
    for h in range(1, 6): q += np.sqrt(np.interp(f * h, np.arange(len(S)) * FS / n, S))
    k = q.argmax(); return c[k] if 0 < k < len(c) - 1 and q[k] > 1.5 * np.median(q) else np.nan


def cut(y, L, kind, who):
    o = []; e = np.sqrt(np.convolve(y ** 2, np.ones(220) / 220, "same")); top = np.percentile(e, 99)
    for i, (t, off, s, m, v) in enumerate(L):
        if off - t < .05 or not 0 <= m - OPEN[s] <= 24: continue
        a, b = int(max(0, t - .12) * FS), int((t + .12) * FS); w = e[a:b]
        if len(w) < 2000: continue
        r = w[441:] - w[:-441]; k = a + int(r.argmax()); nx = [q[0] for q in L if q[0] > t + .15]; z = int(min(t + 5, off + .4, (nx[0] - .12) if nx else 1e9) * FS)
        x = y[k - 220:z].copy()
        if len(x) < .12 * FS or np.abs(x[:int(.2 * FS)]).max() < .1 * top: continue
        p = pitch(x[int(.03 * FS):int(.6 * FS)], m)
        if not np.isfinite(p): continue
        o.append((s, m, float(p), kind, who, x / np.abs(x).max()))
    return o


if __name__ == "__main__":
    A = []
    for z in sorted(Z.glob("P[12]_*.zip")):
        q = zipfile.ZipFile(z); N = [n for n in q.namelist() if "MACOSX" not in n]
        for n in N:
            if not n.endswith(".mid"): continue
            key = Path(n).stem.split("_", 1)[1]; kind = next((v for k, v in KINDS.items() if k in key or k in z.name), None)
            w = [x for x in N if x.endswith(".wav") and "directinput" in x and Path(x).stem.split("_", 1)[1] == key]
            if kind is None or not w: continue
            y, sr = sf.read(io.BytesIO(q.read(w[0])), dtype="float32", always_2d=True); y = y.mean(1); y = resample_poly(y, FS, sr).astype("float32") if sr != FS else y
            L = labels(q.open(n)); c = cut(y, L, kind, z.name[:2]); A += c
            print(z.name, key, kind, "labels", len(L), "kept", len(c), "tuning %.2f +- %.2f" % (np.mean([x[2] - x[1] for x in c]), np.std([x[2] - x[1] for x in c])) if c else "", flush=True)
    X = np.concatenate([a[5] for a in A]); e = np.cumsum([0] + [len(a[5]) for a in A])
    np.savez(DATA / "strings_new.npz", audio=(X * 32000).astype("int16"), edge=e, string=[a[0] for a in A], midi=[a[1] for a in A], pitch=np.array([a[2] for a in A], "float32"), kind=[a[3] for a in A], who=[a[4] for a in A])
    (DATA / "strings_new.npz").replace(DATA / "strings.npz")
    print(len(A), "notes", round(len(X) / FS), "s")
