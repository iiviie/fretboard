"""
Measurements for the song pipeline (server/pipeline). Reads JSON on stdin, writes JSON on stdout.

    uv run --python 3.11 --with librosa==0.10.2.post1 --with numpy [--with soundfile] python scripts/probe.py < request.json

Kinds:
    {"kind": "versions"}                                  python / numpy / scipy / librosa (/ torch / demucs) versions
    {"kind": "recording", "audio": "x.m4a"}               length, tuning offset, loudness sanity
    {"kind": "chordscan", "audio": "x.m4a", "beatsPerBar": 4, "chords": [...], "spotShifts": [3, 0]}
        the chord aligner (scripts/sync.py's own) at all 12 transpositions, plus spot checks of 8
        chord changes at the shifts asked for
    {"kind": "stems", "audio": "x.m4a", "dir": ".cache/stems/htdemucs_6s/<id>"}   (needs soundfile)
        sample counts, lag and residual of the six Demucs stems against the original

scripts/sync.py is loaded as a module and never modified, so its cached results stay valid.
"""
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import warnings

import numpy as np

warnings.filterwarnings('ignore')
HERE = os.path.dirname(os.path.abspath(__file__))


def sync_module():
    spec = importlib.util.spec_from_file_location('appsync', os.path.join(HERE, 'sync.py'))
    S = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(S)
    return S


def versions(_req):
    out = {'python': sys.version.split()[0]}
    for name in ['numpy', 'scipy', 'numba', 'librosa', 'torch', 'demucs', 'soundfile']:
        try:
            out[name] = __import__(name).__version__
        except Exception:
            out[name] = None
    return out


# ---------------------------------------------------------------- recording

def recording(req):
    S = sync_module()
    import librosa
    y = S.load(req['audio'])  # exactly the decode every sync time refers to (mono, 22050 Hz)
    sr = S.SR
    dur = len(y) / sr
    rms = float(np.sqrt(np.mean(y.astype(np.float64) ** 2)) + 1e-12)
    peak = float(np.max(np.abs(y))) if len(y) else 0.0
    clip = float(np.mean(np.abs(y) >= 0.999)) if len(y) else 0.0
    # Digital silence: 50 ms blocks below -60 dBFS.
    blk = int(0.05 * sr)
    n = len(y) // blk
    br = np.sqrt(np.mean(y[: n * blk].reshape(n, blk).astype(np.float64) ** 2, axis=1)) if n else np.zeros(0)
    silent = br < 10 ** (-60 / 20)
    # Longest silent run strictly inside the music (lead-in and tail don't count).
    loud = np.where(~silent)[0]
    longest = 0
    if len(loud):
        inner = silent[loud[0]:loud[-1] + 1]
        run = 0
        for s in inner:
            run = run + 1 if s else 0
            longest = max(longest, run)
    return {
        'durationSec': round(dur, 3),
        'tuningOffsetSemitones': round(float(librosa.estimate_tuning(y=y, sr=sr)), 3),
        'rmsDb': round(20 * np.log10(rms), 2),
        'peak': round(peak, 4),
        'clipFraction': round(clip, 6),
        'silentFraction': round(float(silent.mean()) if n else 1.0, 4),
        'longestInnerSilenceSec': round(longest * 0.05, 2),
    }


# ---------------------------------------------------------------- chord scan + spot checks
# The logic of the recon's check.py: the app's own aligner at 12 transpositions (features computed
# once), and 8 spot checks of change times (is the sheet's chord the best of the song's chords
# right after the change; is the loudest bass pitch the chord's bass).

def chordscan(req):
    S = sync_module()
    librosa = S.librosa
    SR, HOP = S.SR, S.HOP
    y = S.load(req['audio'])
    # The pitch content: the harmonic stems when asked for (beats and loudness stay the mix's).
    yh = y
    if req.get('chroma'):
        yh = S.load(req['chroma'])
        yh = np.pad(yh, (0, max(0, len(y) - len(yh))))[:len(y)]
    # Memoize the heavy features so 12 aligner runs cost one (same inputs, same numbers).
    S.load = lambda p: y
    bg = S.beat_grid(y, req.get('beatBpm'))
    S.beat_grid = lambda yy, near=None: bg
    chroma = S.chroma_of(yh)
    S.chroma_of = lambda yy: chroma

    def shifted(s):
        return [{'pcs': [(p + s) % 12 for p in c['pcs']], 'bass': None if c.get('bass') is None else (c['bass'] + s) % 12} for c in req['chords']]

    runs = []
    for s in range(12):
        full = S.align_chords({'kind': 'chords', 'audio': req['audio'], 'beatsPerBar': req.get('beatsPerBar'), 'chords': shifted(s), 'chroma': req.get('chroma'), 'beatBpm': req.get('beatBpm')})
        runs.append(full)
    fits = [r['quality']['fit'] for r in runs]
    order = sorted(range(12), key=lambda s: (-fits[s], s))
    best, second = order[0], order[1]

    fps = SR / HOP
    C = np.abs(librosa.cqt(yh, sr=SR, hop_length=HOP, fmin=librosa.note_to_hz('C1'), n_bins=36, bins_per_octave=12))
    bass_pc = np.zeros((12, C.shape[1]))
    for i in range(36):
        bass_pc[i % 12] += C[i]

    def win(a, b):
        a, b = max(0, int(a * fps)), min(chroma.shape[1], int(b * fps))
        v = chroma[:, a:b].mean(1) if b > a else np.zeros(12)
        return v / (np.linalg.norm(v) + 1e-9)

    def bass_at(a, b):
        a, b = max(0, int(a * fps)), min(bass_pc.shape[1], int(b * fps))
        return int(np.argmax(bass_pc[:, a:b].mean(1))) if b > a else -1

    n_spots = int(req.get('spotCount') or 8)

    def spotcheck(chords, changes):
        key = lambda c: (tuple(c['pcs']), c.get('bass'))
        uniq = []
        for c in chords:
            if c['pcs'] and key(c) not in uniq:
                uniq.append(key(c))
        if not uniq:
            return [], {'rank1': 0, 'bassMatch': 0, 'visibleChange': 0, 'n': 0}
        T = np.stack([S.chord_template(list(p), b) for p, b in uniq])
        idx = [i for i, t in enumerate(changes) if t is not None]
        real = [i for i in idx if i > 0 and chords[i]['pcs'] and key(chords[i]) != key(chords[i - 1])]
        pick = [real[int(round(k))] for k in np.linspace(0, len(real) - 1, n_spots)] if len(real) >= n_spots else real
        spots = []
        for i in pick:
            t = changes[i]
            nxt = next((changes[j] for j in range(i + 1, len(changes)) if changes[j] is not None), t + 2)
            w = min(2.0, max(0.5, nxt - t))
            after, before = win(t, t + w), win(t - min(2.0, w), t)
            c, p = chords[i], chords[i - 1]
            me = S.chord_template(c['pcs'], c.get('bass'))
            prev = S.chord_template(p['pcs'], p.get('bass')) if p['pcs'] else np.zeros(12)
            rank = int(((T @ after) > float(me @ after) + 1e-9).sum()) + 1
            want = (c.get('bass') if c.get('bass') is not None else c['pcs'][0]) % 12
            b = bass_at(t, t + w)
            spots.append({
                't': t, 'rank': rank, 'nChords': len(uniq), 'bassAudio': b, 'bassWanted': want, 'bassMatch': b == want,
                'visibleChange': bool(float(me @ after) > float(prev @ after) and float(prev @ before) >= float(me @ before)),
            })
        return spots, {
            'rank1': sum(s['rank'] == 1 for s in spots),
            'bassMatch': sum(s['bassMatch'] for s in spots),
            'visibleChange': sum(s['visibleChange'] for s in spots),
            'n': len(spots),
        }

    spots = {}
    for s in sorted(set(int(x) % 12 for x in (req.get('spotShifts') or [])) | {best}):
        detail, summary = spotcheck(shifted(s), runs[s]['changes'])
        spots[str(s)] = {'summary': summary, 'spots': detail}

    return {
        'tempo': runs[0]['tempo'],
        'fitByShift': [{'shift': s, **runs[s]['quality']} for s in range(12)],
        'bestShift': best,
        'secondShift': second,
        'margin': round(fits[best] - fits[second], 3),
        'spots': spots,
    }


# ---------------------------------------------------------------- stems

def stems(req):
    import soundfile as sf
    ffmpeg = shutil.which('ffmpeg') or '/opt/homebrew/bin/ffmpeg'
    raw = subprocess.run([ffmpeg, '-v', 'error', '-i', req['audio'], '-ac', '2', '-ar', '44100', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    orig = np.frombuffer(raw, dtype=np.float32).reshape(-1, 2)
    names = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']
    present = [s for s in names if os.path.exists(os.path.join(req['dir'], f'{s}.flac'))]
    out = {'present': present, 'origSamples': int(len(orig))}
    if len(present) < len(names):
        return out
    st = {}
    rates = set()
    for s in names:
        data, rate = sf.read(os.path.join(req['dir'], f'{s}.flac'), dtype='float32', always_2d=True)
        st[s] = data
        rates.add(rate)
    lens = {s: int(len(v)) for s, v in st.items()}
    n = min(len(orig), *lens.values())
    tot = sum(v[:n] for v in st.values())
    rms = lambda x: float(np.sqrt(np.mean(x.astype(np.float64) ** 2)) + 1e-12)
    # Lag of the stems' sum against the original: cross-correlation of the first 60 s, +-50 ms.
    m = min(n, 44100 * 60)
    a = orig[:m].mean(1).astype(np.float64)
    b = tot[:m].mean(1).astype(np.float64)
    L = 2205
    size = 1 << int(np.ceil(np.log2(2 * m)))
    xc = np.fft.irfft(np.fft.rfft(a, size) * np.conj(np.fft.rfft(b, size)), size)
    cand = np.concatenate([xc[-L:], xc[:L + 1]])
    lag = int(np.argmax(cand)) - L
    out.update({
        'stemSampleRates': sorted(rates),
        'stemSamples': lens,
        'residualDb': round(20 * np.log10(rms(orig[:n] - tot) / rms(orig[:n])), 2),
        'lagSamples': lag,
        'rmsShare': {s: round(rms(v[:n]) / rms(orig[:n]), 3) for s, v in st.items()},
    })
    return out


KINDS = {'versions': versions, 'recording': recording, 'chordscan': chordscan, 'stems': stems}

if __name__ == '__main__':
    req = json.load(sys.stdin)
    if req.get('kind') not in KINDS:
        raise SystemExit('unknown kind')
    json.dump(KINDS[req['kind']](req), sys.stdout)
