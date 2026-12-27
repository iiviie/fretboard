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
    # At the recording's own tuning (an off-pitch original stays in its bins; chroma_cqt estimates it too).
    C = np.abs(librosa.cqt(yh, sr=SR, hop_length=HOP, fmin=librosa.note_to_hz('C1'), n_bins=36, bins_per_octave=12, tuning=float(librosa.estimate_tuning(y=yh, sr=SR))))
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
    """A second of every file at a time: a 20-minute song's stems held whole are 3 GB."""
    import soundfile as sf
    ffmpeg = shutil.which('ffmpeg') or '/opt/homebrew/bin/ffmpeg'
    names = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']
    path = {s: os.path.join(req['dir'], f'{s}.flac') for s in names}
    present = [s for s in names if os.path.exists(path[s])]
    whole = len(present) == len(names)

    def reader(file, *how):
        # Not soundfile, which seeks at every read: the separator's flac files have no table for that.
        return subprocess.Popen([ffmpeg, '-v', 'error', '-i', file, *how, '-f', 'f32le', '-'], stdout=subprocess.PIPE)

    run = {'orig': reader(req['audio'], '-ac', '2', '-ar', '44100'), **({s: reader(path[s], '-ac', '2') for s in names} if whole else {})}
    M = 44100 * 60
    heads, power = [], {k: 0.0 for k in ['orig', 'rest', *names]}
    samples = {k: 0 for k in run}
    same = True
    while True:
        block = {k: np.frombuffer(p.stdout.read(44100 * 8), dtype=np.float32).reshape(-1, 2) for k, p in run.items()}
        if not any(len(v) for v in block.values()):
            break
        at = samples['orig']
        for k, v in block.items():
            samples[k] += len(v)
        # Compared as far as all of them go.
        n = min(len(v) for v in block.values()) if whole and same else 0
        same = same and n == 44100
        if not n:
            continue
        orig = block.pop('orig')[:n]
        tot = sum(v[:n] for v in block.values())
        for k, v in {'orig': orig, 'rest': orig - tot, **block}.items():
            power[k] += float(np.sum(v[:n].astype(np.float64) ** 2))
        if at < M:
            heads.append((orig.mean(1).astype(np.float64), tot.mean(1).astype(np.float64)))
    for k, p in run.items():
        if p.wait():
            raise RuntimeError(f"ffmpeg could not decode {'the recording' if k == 'orig' else k}")
    out = {'present': present, 'origSamples': samples['orig']}
    if not whole:
        return out
    lens = {s: samples[s] for s in names}
    n = min(samples.values())
    rms = lambda k: float(np.sqrt(power[k] / (2 * n)) + 1e-12)
    # Lag of the stems' sum against the original: cross-correlation of the first 60 s, +-50 ms.
    m = min(n, M)
    a, b = (np.concatenate([h[i] for h in heads])[:m] for i in (0, 1))
    L = 2205
    size = 1 << int(np.ceil(np.log2(2 * m)))
    xc = np.fft.irfft(np.fft.rfft(a, size) * np.conj(np.fft.rfft(b, size)), size)
    cand = np.concatenate([xc[-L:], xc[:L + 1]])
    lag = int(np.argmax(cand)) - L
    out.update({
        'stemSampleRates': sorted({sf.info(path[s]).samplerate for s in names}),
        'stemSamples': lens,
        'residualDb': round(20 * np.log10(rms('rest') / rms('orig')), 2),
        'lagSamples': lag,
        'rmsShare': {s: round(rms(s) / rms('orig'), 3) for s in names},
    })
    return out


# ---------------------------------------------------------------- tab placement checks
# Independent checks of where a tab's bars were placed, for parts whose own onset gate is blind
# (distorted guitars): the transcription's DRUM part against the drums stem (confirms the tempo
# and grid), and the tab's pitched notes against the harmonic stems' chroma (supports the beat /
# bar offset). Every check is compared with deliberately wrong placements.

def onsets_of(path):
    S = sync_module()
    librosa = S.librosa
    y = S.load(path)
    oe = librosa.onset.onset_strength(y=y, sr=S.SR, hop_length=S.HOP)
    return librosa.onset.onset_detect(onset_envelope=oe, sr=S.SR, hop_length=S.HOP, units='time'), len(y) / S.SR


def band_onsets(path, lo_hz, hi_hz):
    """Onsets of one frequency band of a stem (kick: below ~150 Hz; snare: the mid band)."""
    S = sync_module()
    librosa = S.librosa
    y = S.load(path)
    D = np.abs(librosa.stft(y, n_fft=2048, hop_length=S.HOP)) ** 2
    f = librosa.fft_frequencies(sr=S.SR, n_fft=2048)
    band = librosa.power_to_db(D[(f >= lo_hz) & (f < hi_hz)])
    oe = librosa.onset.onset_strength(S=band, sr=S.SR, hop_length=S.HOP)
    return librosa.onset.onset_detect(onset_envelope=oe, sr=S.SR, hop_length=S.HOP, units='time'), len(y) / S.SR


def share_near(times, on, dur, tol):
    t = np.array([x for x in times if 0 <= x <= dur])
    if not len(t) or not len(on):
        return None
    j = np.searchsorted(on, t)
    d = np.minimum(np.abs(on[np.clip(j, 0, len(on) - 1)] - t), np.abs(on[np.clip(j - 1, 0, len(on) - 1)] - t))
    return round(float(np.mean(d < tol)), 4)


def tabcheck(req):
    """
    req: beatTimes (time of every notated beat 0..N, s), drumBeats (beats of the drum part's
    notes), pitched ([[beat, dur, [midi...], isBass], ...]), drums (drums stem), harmonic
    (harmonic stems file), beatsPerBar, shifts (beats to test, e.g. [-8,-4,-2,-1,1,2,4,8]).
    """
    S = sync_module()
    librosa = S.librosa
    bt = np.array(req['beatTimes'], dtype=float)
    spb = float(np.median(np.diff(bt))) if len(bt) > 1 else 0.5

    def time_of(b):
        i = int(np.floor(b))
        if i < 0:
            return float(bt[0] + b * spb)
        if i >= len(bt) - 1:
            return float(bt[-1] + (b - (len(bt) - 1)) * spb)
        return float(bt[i] + (b - i) * (bt[i + 1] - bt[i]))

    out = {}
    # Drums: the drum part's notes where this placement puts them, vs the drums stem's onsets.
    if req.get('drums') and req.get('drumBeats'):
        on, dur = onsets_of(req['drums'])
        true = [time_of(b) for b in req['drumBeats']]
        t0 = time_of(0)
        variants = {'true': true, 'x0.98': [t0 + (t - t0) * 0.98 for t in true], 'x1.02': [t0 + (t - t0) * 1.02 for t in true]}
        for f in req.get('scales', []):
            variants['x%g' % f] = [t0 + (t - t0) * f for t in true]
        for s in req.get('shifts', []):
            variants['%+g beats' % s] = [time_of(b + s) for b in req['drumBeats']]
        out['drums'] = {
            'notes': len(req['drumBeats']),
            'onsets': int(len(on)),
            # The share a placement would get by chance: onsets this dense cover this much of the time.
            'chance60ms': round(float(1 - np.exp(-len(on) / max(dur, 1e-9) * 0.12)), 4),
            'within60ms': {k: share_near(v, on, dur, 0.06) for k, v in variants.items()},
            'within30ms': {k: share_near(v, on, dur, 0.03) for k, v in variants.items()},
        }
    # Kick and snare: the drum part's kick notes (GM 35/36) against the low band's onsets and its
    # snare notes (38/40) against the mid band's, at the placement and shifted by whole beats. A
    # one-beat error swaps downbeat and backbeat, which the all-onsets share can't see.
    if req.get('drums') and (req.get('kickBeats') or req.get('snareBeats')):
        lo_on, dur = band_onsets(req['drums'], 20, 150)
        mid_on, _ = band_onsets(req['drums'], 150, 4000)
        def hits(sh):
            # Per drum note (kicks then snares): is it within 60 ms of an onset of its band?
            out_h = []
            for beats, on in ((req.get('kickBeats', []), lo_on), (req.get('snareBeats', []), mid_on)):
                for b in beats:
                    t = time_of(b + sh)
                    if not (0 <= t <= dur) or not len(on):
                        out_h.append(None)
                        continue
                    j = np.searchsorted(on, t)
                    d = min(abs(on[min(j, len(on) - 1)] - t), abs(on[max(j - 1, 0)] - t))
                    out_h.append(bool(d < 0.06))
            return out_h

        ks = {}
        h0 = hits(0)
        for sh in [0] + list(req.get('kickSnareShifts', [-3, -2, -1, 1, 2, 3])):
            k = share_near([time_of(b + sh) for b in req.get('kickBeats', [])], lo_on, dur, 0.06)
            n = share_near([time_of(b + sh) for b in req.get('snareBeats', [])], mid_on, dur, 0.06)
            e = {'kick': k, 'snare': n, 'both': None if k is None or n is None else round((k + n) / 2, 4)}
            if sh:
                # McNemar on the same notes: hit at the placement but not shifted (b) vs the reverse (c).
                hs = hits(sh)
                b = sum(1 for x, y in zip(h0, hs) if x is not None and y is not None and x and not y)
                c = sum(1 for x, y in zip(h0, hs) if x is not None and y is not None and y and not x)
                e.update({'b': b, 'c': c, 'z': round((b - c) / np.sqrt(b + c), 2) if b + c else 0.0})
            ks['%+g' % sh if sh else '0'] = e
        # Kick and snare at the placement time-scaled ×0.98 / ×1.02 (a tempo check that doesn't
        # depend on how dense the whole kit is).
        t0 = time_of(0)
        scaled = {}
        for f in (0.98, 1.02):
            scaled['x%g' % f] = {
                'kick': share_near([t0 + (time_of(b) - t0) * f for b in req.get('kickBeats', [])], lo_on, dur, 0.06),
                'snare': share_near([t0 + (time_of(b) - t0) * f for b in req.get('snareBeats', [])], mid_on, dur, 0.06),
            }
        out['kickSnare'] = {'kicks': len(req.get('kickBeats', [])), 'snares': len(req.get('snareBeats', [])), 'lowOnsets': int(len(lo_on)), 'midOnsets': int(len(mid_on)),
                            'lowChance60ms': round(float(1 - np.exp(-len(lo_on) / max(dur, 1e-9) * 0.12)), 4), 'midChance60ms': round(float(1 - np.exp(-len(mid_on) / max(dur, 1e-9) * 0.12)), 4),
                            'byShift': ks, 'scaled': scaled}
    # Pitch: per notated beat, the tab's pitch classes (all pitched parts, bass weighted) against
    # the harmonic stems' chroma over that beat's time, at the placement and shifted by s beats.
    if req.get('harmonic') and req.get('pitched'):
        y = S.load(req['harmonic'])
        hop = S.HOP
        ch = librosa.feature.chroma_cqt(y=y, sr=S.SR, hop_length=hop, bins_per_octave=36)
        fps = S.SR / hop
        nb = len(bt) - 1
        tab = np.zeros((nb, 12))
        for b, d, midis, is_bass in req['pitched']:
            for k in range(max(0, int(np.floor(b))), min(nb, int(np.ceil(b + d)))):
                ov = min(k + 1, b + d) - max(k, b)
                if ov > 0:
                    for m in midis:
                        tab[k, int(m) % 12] += ov * (1.5 if is_bass else 1.0)
        has = tab.sum(1) > 0
        tabn = tab / (np.linalg.norm(tab, axis=1, keepdims=True) + 1e-9)

        def audio_beat(k):
            a, b = time_of(k), time_of(k + 1)
            fa, fb = max(0, int(a * fps)), min(ch.shape[1], int(b * fps))
            if fb <= fa:
                return None
            v = ch[:, fa:fb].mean(1)
            return v / (np.linalg.norm(v) + 1e-9)

        aud = [audio_beat(k) for k in range(-max([abs(x) for x in req.get('shifts', [0])] + [0]), nb + max([abs(x) for x in req.get('shifts', [0])] + [0]))]
        off = max([abs(x) for x in req.get('shifts', [0])] + [0])

        def score(s):
            vals = []
            for k in range(nb):
                if not has[k]:
                    continue
                a = aud[k + s + off] if 0 <= k + s + off < len(aud) else None
                if a is not None:
                    vals.append(float(tabn[k] @ a))
            return round(float(np.mean(vals)), 4) if vals else None

        def self_sim(s):
            vals = [float(tabn[k] @ tabn[k + s]) for k in range(nb) if 0 <= k + s < nb and has[k] and has[k + s]]
            return round(float(np.mean(vals)), 4) if vals else None

        shifts = [0] + list(req.get('shifts', []))
        # Every transposition of the tab at the placement: 0 should win clearly (else the tab's
        # tuning or capo was read wrong).
        A0 = np.stack([aud[k + off] if aud[k + off] is not None else np.zeros(12) for k in range(nb)])
        trans = {}
        for t in range(12):
            r = np.roll(tabn, t, axis=1)
            v = (r * A0).sum(1)[has]
            trans[str(t)] = round(float(v.mean()), 4) if len(v) else None
        # Permutation null: the tab's bars shuffled (only bars of equal length swap), best minus
        # second-best score over the same candidate shifts, N times with a fixed seed.
        null = []
        nshuf = int(req.get('nullShuffles') or 0)
        # No other feasible placement (the tab fills the recording or doesn't fit it): no null.
        if nshuf and req.get('barStarts') and len(req.get('shifts', [])) >= 1:
            starts = [int(round(x)) for x in req['barStarts']] + [nb]
            bars = [(starts[i], starts[i + 1]) for i in range(len(starts) - 1)]
            Afull = np.stack([a if a is not None else np.zeros(12) for a in aud])
            rng = np.random.default_rng(int(req.get('nullSeed') or 0))
            cand = [0] + list(req.get('shifts', []))
            for _ in range(nshuf):
                order = list(range(len(bars)))
                bylen = {}
                for i, (a, b) in enumerate(bars):
                    bylen.setdefault(b - a, []).append(i)
                for ids in bylen.values():
                    perm = rng.permutation(ids)
                    for src, dst in zip(ids, perm):
                        order[dst] = src
                rows = np.zeros_like(tabn)
                hs = np.zeros(nb, dtype=bool)
                for slot, src in enumerate(order):
                    a, b = bars[slot]
                    sa, sb = bars[src]
                    rows[a:b] = tabn[sa:sb]
                    hs[a:b] = has[sa:sb]
                sc = []
                idx = np.where(hs)[0]
                for sft in cand:
                    j = idx + sft + off
                    ok = (j >= 0) & (j < len(Afull))
                    sc.append(float((rows[idx[ok]] * Afull[j[ok]]).sum(1).mean()) if ok.any() else -1)
                sc.sort(reverse=True)
                null.append(round(sc[0] - sc[1], 5))
        out['pitch'] = {
            'transpositions': trans,
            'nullMargins': null,
            'beats': int(has.sum()),
            'score': {('%+g' % s if s else '0'): score(s) for s in shifts},
            # How alike the tab is to itself shifted: near 1 means that shift can't be told apart.
            'selfSimilarity': {('%+g' % s): self_sim(s) for s in req.get('shifts', [])},
        }
    return out


def attacks(req):
    """
    Note attacks per part: the share of each part's notes (times on the shared bar grid) within
    60 ms of an onset of its stem. req: parts [{index, stem, times}].
    """
    cache = {}
    out = []
    for p in req['parts']:
        if p['stem'] not in cache:
            cache[p['stem']] = onsets_of(p['stem'])
        on, dur = cache[p['stem']]
        out.append({'index': p['index'], 'notes': len(p['times']), 'stemOnsets': int(len(on)), 'within60ms': share_near(p['times'], on, dur, 0.06)})
    return {'parts': out}


KINDS = {'versions': versions, 'recording': recording, 'chordscan': chordscan, 'stems': stems, 'tabcheck': tabcheck, 'attacks': attacks}

if __name__ == '__main__':
    req = json.load(sys.stdin)
    if req.get('kind') not in KINDS:
        raise SystemExit('unknown kind')
    json.dump(KINDS[req['kind']](req), sys.stdout)
