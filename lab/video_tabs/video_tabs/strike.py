"""Struck again, or still ringing? A new strike makes a note's own overtones jump; a string that rings on does not. Measured on the sound itself."""
import numpy as np
from scipy.signal import resample_poly


def rises(y,sr,r,n=2048):
    y=resample_poly(y,22050,sr) if sr!=22050 else y; w=np.hanning(n); f=np.arange(n//2+1)*22050/n; o=[]
    def spec(t): a=int(t*22050); x=y[max(0,a):max(0,a)+n]; return np.abs(np.fft.rfft(np.pad(x,(0,n-len(x)))*w))+1e-6
    top=np.percentile(np.abs(y),99.5)
    for q in r:
        f0=440*2**((q["midi"]-69)/12); H=[h for h in range(1,9) if h*f0<9000]; best=-99; lvl=-99
        for d in (-.02,0,.02,.04):
            t=q["t"]+d; A,B=spec(t-.093-.005),spec(t+.005); a=np.array([A[max(0,int(h*f0/22050*n)-1):int(h*f0/22050*n)+3].max() for h in H]); b=np.array([B[max(0,int(h*f0/22050*n)-1):int(h*f0/22050*n)+3].max() for h in H]); k=np.argsort(-b)[:4]; v=float(np.median(20*np.log10(b[k]/a[k]))); 
            if v>best: best=v; lvl=float(20*np.log10(b.max()/(top*n/4)))
        o.append((best,lvl))
    return np.array(o)


def really(y, sr, notes, need=6., sure=.8, run=4):
    """drop repeats of a pitch that was still ringing when the sound shows no strike; not asked of notes believed over `sure`, nor in a steady run of
    one note (fast muted picking hides the jump), nor in a chord (a chord struck again while it rings hardly jumps: it cost .03 on the exam). notes: t, midi, conf (belief), ring (how clearly the pitch sounded just before)"""
    last = {}; ask = []; T = {}
    for i, n in enumerate(notes):
        if n["ring"] > .4 and n["t"] - last.get(n["midi"], -9) < 1.5 and n["conf"] < sure: ask.append(i)
        last[n["midi"]] = n["t"]; T.setdefault(n["midi"], []).append(n["t"])
    A = np.array([n["t"] for n in notes]); ask = [i for i in ask if sum(0 < abs(t - notes[i]["t"]) < .6 for t in T[notes[i]["midi"]]) < run and (np.abs(A - notes[i]["t"]) < .05).sum() < 2]
    if not ask: return notes
    v = rises(y, sr, [notes[i] for i in ask])[:, 0]; bad = {i for i, x in zip(ask, v) if x < need}; return [n for i, n in enumerate(notes) if i not in bad]
