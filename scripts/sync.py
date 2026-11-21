"""
Line a song's chords (or tab notes) up with its real recording.

    uv run --python 3.11 --with librosa==0.10.2.post1 --with numpy python scripts/sync.py < request.json

Request (JSON on stdin):
    {"kind": "chords", "audio": "path.m4a", "beatsPerBar": 4,
     "chords": [{"pcs": [11, 2, 6], "bass": 11}, ...]}          # in playing order
    {"kind": "notes", "audio": "path.m4a", "vocals": "stem.mp3",
     "notes": [{"t": 0, "dur": 1.5, "midi": [55]}, ...]}         # t, dur in score beats

Response (JSON on stdout): beat grid plus a time for every chord change or note,
and quality numbers so a result can be judged without listening.
"""
import json
import sys
import warnings

import numpy as np

warnings.filterwarnings('ignore')
import librosa  # noqa: E402

SR = 22050
HOP = 512


def load(path):
    """Decode with ffmpeg directly: audioread's fallback decoders can return slightly wrong timing."""
    import shutil
    import subprocess
    ffmpeg = shutil.which('ffmpeg') or '/opt/homebrew/bin/ffmpeg'
    raw = subprocess.run([ffmpeg, '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def beat_grid(y):
    oenv = librosa.onset.onset_strength(y=y, sr=SR, hop_length=HOP)
    tempo, beats = librosa.beat.beat_track(onset_envelope=oenv, sr=SR, hop_length=HOP, units='frames', tightness=120)
    onsets = librosa.onset.onset_detect(onset_envelope=oenv, sr=SR, hop_length=HOP, backtrack=False, units='time')
    return float(np.atleast_1d(tempo)[0]), beats, oenv, onsets


# ---------------------------------------------------------------- chords

def chord_template(pcs, bass):
    t = np.zeros(12)
    for i, pc in enumerate(pcs):
        t[pc % 12] += 1.0 if i < 3 else 0.6
    if bass is not None:
        t[bass % 12] += 0.5
    return t / (np.linalg.norm(t) + 1e-9)


def align_chords(req):
    y = load(req['audio'])
    tempo, beats, oenv, onsets = beat_grid(y)
    chroma = librosa.feature.chroma_cqt(y=y, sr=SR, hop_length=HOP, bins_per_octave=36)
    rms = librosa.feature.rms(y=y, hop_length=HOP)[0]
    bounds = np.concatenate([[0], beats, [chroma.shape[1]]])
    # One chroma vector and loudness per beat.
    bc = np.stack([chroma[:, a:b].mean(1) if b > a else chroma[:, a] for a, b in zip(bounds[:-1], bounds[1:])], 1)
    bl = np.array([rms[a:b].mean() if b > a else 0 for a, b in zip(bounds[:-1], bounds[1:])])
    bc = bc / (np.linalg.norm(bc, axis=0, keepdims=True) + 1e-9)
    B = bc.shape[1]
    times = librosa.frames_to_time(bounds[:-1], sr=SR, hop_length=HOP)

    seq = req['chords']
    names = [json.dumps([c['pcs'], c.get('bass')]) for c in seq]
    uniq = sorted(set(names))
    sym = np.array([uniq.index(n) for n in names])
    T = np.stack([chord_template(*json.loads(u)) for u in uniq])  # U x 12
    cos = T @ bc  # U x B
    quiet = bl < 0.12 * np.percentile(bl, 95)
    LAM = 6.0
    emit = LAM * cos
    emit[:, quiet] -= 3.0
    # "No chord" (intro silence, outro tail): neutral, favoured when quiet.
    emitN = np.full(B, LAM * 0.55) + np.where(quiet, 2.0, 0.0)
    cum = np.concatenate([np.zeros((len(uniq), 1)), np.cumsum(emit, 1)], 1)
    cumN = np.concatenate([[0], np.cumsum(emitN)])

    K = len(seq)
    music = int((~quiet).sum())
    bpb = int(req.get('beatsPerBar') or 4)

    def viterbi(expected):
        DMAX = 4 * bpb + 1
        d = np.arange(1, DMAX + 1)
        prior = {}
        for s in range(len(uniq)):
            e = expected[s]
            p = -0.5 * ((np.log(d) - np.log(e)) / 0.45) ** 2
            p += np.where(d % bpb == 0, 0.6, 0) + np.where(d % 2 == 0, 0.3, 0)
            prior[s] = p
        NEG = -1e18
        best = np.full((K + 1, B + 1), NEG)
        back = np.zeros((K + 1, B + 1, 2), dtype=np.int32)  # (duration, came from k-1 or k-2)
        best[0] = cumN  # everything before the first chord is "no chord"
        SKIP = -6.0
        for k in range(1, K + 1):
            s = sym[k - 1]
            for j, dd in enumerate(d):
                if dd > B:
                    break
                seg = cum[s, dd:] - cum[s, :-dd]
                for came, pen in ((1, 0.0), (2, SKIP)):
                    if k - came < 0:
                        continue
                    cand = best[k - came, :-dd] + seg + prior[s][j] + pen
                    better = cand > best[k, dd:]
                    best[k, dd:][better] = cand[better]
                    back[k, dd:, 0][better] = dd
                    back[k, dd:, 1][better] = came
        # Everything after the last chord is "no chord" too.
        total = best[K] + (cumN[B] - cumN)
        t = int(np.argmax(total))
        k = K
        starts = [None] * K
        while k > 0 and t > 0:
            dd, came = back[k, t]
            if dd == 0:
                break
            starts[k - 1] = t - dd
            if came == 2 and k >= 2:
                starts[k - 2] = None  # skipped
            t -= dd
            k -= came
        return starts

    # Pass 1: one broad guess for every chord. Pass 2: each chord's own typical length.
    first = viterbi({s: max(1.0, music / K) for s in range(len(uniq))})
    lengths = {}
    for i, st in enumerate(first):
        nxt = next((first[j] for j in range(i + 1, K) if first[j] is not None), None)
        if st is not None and nxt is not None:
            lengths.setdefault(sym[i], []).append(nxt - st)
    expected = {s: float(np.median(lengths[s])) if s in lengths else music / K for s in range(len(uniq))}
    starts = viterbi(expected)

    change_times = [round(float(times[st]), 3) if st is not None else None for st in starts]
    # Quality: how well each beat's sound matches the chord shown, vs spreading chords evenly.
    shown = np.full(B, -1)
    for i, st in enumerate(starts):
        if st is None:
            continue
        nxt = next((starts[j] for j in range(i + 1, K) if starts[j] is not None), None)
        shown[st:nxt if nxt is not None else st + int(round(expected[sym[i]]))] = sym[i]
    on = (shown >= 0) & ~quiet
    fit = float(cos[shown[on], np.where(on)[0]].mean()) if on.any() else 0.0
    first_b = int(np.argmax(~quiet))
    last_b = B - int(np.argmax(~quiet[::-1]))
    even = np.linspace(first_b, last_b, K + 1).astype(int)
    ev = np.full(B, -1)
    for i in range(K):
        ev[even[i]:even[i + 1]] = sym[i]
    on2 = (ev >= 0) & ~quiet
    fit_even = float(cos[ev[on2], np.where(on2)[0]].mean())
    # Best possible: the best-matching chord of the song on every beat.
    fit_oracle = float(cos[:, ~quiet].max(0).mean())
    return {
        'tempo': round(tempo, 2),
        'beats': [round(float(x), 3) for x in librosa.frames_to_time(beats, sr=SR, hop_length=HOP)],
        'changes': change_times,
        'quality': {'fit': round(fit, 3), 'evenlySpread': round(fit_even, 3), 'bestPossible': round(fit_oracle, 3), 'skipped': sum(c is None for c in change_times)},
    }


if __name__ == '__main__':
    req = json.load(sys.stdin)
    if req['kind'] == 'chords':
        out = align_chords(req)
    else:
        raise SystemExit('unknown kind')
    json.dump(out, sys.stdout)
