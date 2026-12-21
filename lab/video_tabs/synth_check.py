"""Is the generator honest? Labelled pitch against measured pitch on dry strings, and how known trackers do on it."""
import numpy as np
from video_tabs import synth, lead, articulate
from video_tabs.bp import posteriors
from video_tabs.notes import score
from base import decode

def f0_err(seed):
    _, notes, pitch, m, dry = synth.take(seed, 12, dry=True); e = []
    one = np.flatnonzero((pitch > 0).sum(0) == 1)
    for t in one[::7]:
        p = pitch[:, t].max(); a = t * synth.HOP * 2 - 2048
        if a < 0 or a + 4096 > len(dry): continue
        if (pitch[:, max(0, t - 4):t + 5].max(0) < p - .1).any() or (pitch[:, max(0, t - 4):t + 5].max(0) > p + .1).any() : continue
        z = np.abs(np.fft.rfft(dry[a:a + 4096] * np.hanning(4096), 1 << 17)); c = p + np.arange(-1, 1.001, .02)
        s = sum(np.log(z[np.rint(440 * 2 ** ((c - 69) / 12) * h * (1 << 17) / synth.FS).astype(int)] + 1e-3) for h in (1, 2, 3, 4))
        e.append(c[s.argmax()] - p)
    return e
if __name__ == "__main__":
    e = np.concatenate([f0_err(s) for s in range(100, 112)]); print("pitch error semitones: median %.3f, 90%% within %.3f (n %d)" % (np.median(e), np.percentile(abs(e), 90), len(e)))
    for s in range(200, 212):
        y, n, p, m = synth.take(s, 25)
        r = [dict(t=a, off=b, midi=c, string=st) for a, b, st, c, k, *_ in n if k != synth.DEAD]
        q = posteriors(np.clip(y * .7, -1, 1), 22050); b = max((score(r, decode(q, a))["note"]["f"], a) for a in (.3, .45, .6))
        tr = lead.transcribe(y, 22050, voice=.32, jump=3.0, full=True)[1]; l = score(r, articulate.notes(tr))["note"]
        print(s, m, len(r), "basic-pitch", b, "salience", l, flush=True)
