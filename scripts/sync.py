"""
Line a song's chords (or tab notes) up with its real recording.

    uv run --python 3.11 --with librosa==0.10.2.post1 --with numpy python scripts/sync.py < request.json

Request (JSON on stdin):
    {"kind": "chords", "audio": "path.m4a", "beatsPerBar": 4,
     "chords": [{"pcs": [11, 2, 6], "bass": 11}, ...],          # in playing order
     "chroma": "harmonic.flac",                                 # optional: the pitch content is read
                                                                # from this file (the harmonic stems),
                                                                # beats and loudness from "audio"
     "beatBpm": 159}                                            # optional: track beats near this tempo
    {"kind": "notes", "audio": "path.m4a", "vocals": "stem.mp3",
     "notes": [{"t": 0, "dur": 1.5, "midi": [55]}, ...],         # t, dur in score beats
     "bpm": 154.2,                                               # optional: the transcription's tempo
     "tempoMap": [{"beat": 0, "bpm": 74}, {"beat": 16, "bpm": 162}, ...]}
                                                                # optional: its tempo changes (quarter
                                                                # beats); bpm is then their average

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


def beat_grid(y, near=None):
    """
    Beats of the recording. `near` (bpm): look for the tempo only within 8% of it (the reference
    tempo, when the free tracker locked onto 2/3 or 1/2 of it); the tempo is still measured, not set.
    """
    oenv = librosa.onset.onset_strength(y=y, sr=SR, hop_length=HOP)
    if near:
        import scipy.stats
        prior = scipy.stats.uniform(loc=float(near) * 0.92, scale=float(near) * 0.16)
        bpm = float(librosa.feature.tempo(onset_envelope=oenv, sr=SR, hop_length=HOP, prior=prior)[0])
        tempo, beats = librosa.beat.beat_track(onset_envelope=oenv, sr=SR, hop_length=HOP, units='frames', tightness=120, bpm=bpm)
    else:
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


def chroma_of(y):
    return librosa.feature.chroma_cqt(y=y, sr=SR, hop_length=HOP, bins_per_octave=36)


def align_chords(req):
    y = load(req['audio'])
    tempo, beats, oenv, onsets = beat_grid(y, req.get('beatBpm'))
    if req.get('chroma'):
        h = load(req['chroma'])
        h = np.pad(h, (0, max(0, len(y) - len(h))))[:len(y)]
        chroma = chroma_of(h)
    else:
        chroma = chroma_of(y)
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
        # The grid's own tempo: from the median beat interval, not the tracker's tempo estimate
        # (a re-tracked grid can keep its beats while the estimate moves).
        'tempo': round(60.0 / float(np.median(np.diff(librosa.frames_to_time(beats, sr=SR, hop_length=HOP)))) if len(beats) > 2 else tempo, 2),
        'beats': [round(float(x), 3) for x in librosa.frames_to_time(beats, sr=SR, hop_length=HOP)],
        'changes': change_times,
        'quality': {'fit': round(fit, 3), 'evenlySpread': round(fit_even, 3), 'bestPossible': round(fit_oracle, 3), 'skipped': sum(c is None for c in change_times)},
    }


# ---------------------------------------------------------------- notes

def stem_or_mix(req, name):
    return load(req[name]) if req.get(name) else None


def pitch_track(y):
    """Sung pitch every 10 ms (MIDI float, nan when unvoiced)."""
    hop = 256
    f0, voiced, _ = librosa.pyin(y, fmin=librosa.note_to_hz('C3'), fmax=librosa.note_to_hz('C6'), sr=SR, hop_length=hop, frame_length=2048)
    m = librosa.hz_to_midi(f0)
    m[~voiced] = np.nan
    return m, hop / SR


def sung_notes(m, dt):
    """Stable runs of one pitch (>= 80 ms): [midi, start, end]."""
    out = []
    cur = None
    for i, x in enumerate(m):
        r = None if np.isnan(x) else int(round(x))
        if cur is not None and r == cur[0]:
            cur[2] = (i + 1) * dt
            continue
        if cur is not None and cur[0] is not None and cur[2] - cur[1] >= 0.08:
            out.append(cur)
        cur = [r, i * dt, (i + 1) * dt]
    if cur is not None and cur[0] is not None and cur[2] - cur[1] >= 0.08:
        out.append(cur)
    return out


import os
W_ACC = float(os.environ.get('W_ACC', 0.1))  # tuned on First Love: see README
UNVOICED = float(os.environ.get('UNVOICED', 0.45))
SLACK = float(os.environ.get('SLACK', 0.5))


class AlignError(Exception):
    pass


def uniform_beats(tempo_map, bpm):
    """
    Score beat -> beats at a steady `bpm` taking the same time, through the tempo map's changes,
    so the rest of the aligner can work at one tempo while every section keeps its own length.
    """
    marks = sorted((float(m['beat']), float(m['bpm'])) for m in tempo_map if float(m['bpm']) > 0)
    starts = [b for b, _ in marks]
    secs = [0.0]
    for (b0, q0), (b1, _) in zip(marks[:-1], marks[1:]):
        secs.append(secs[-1] + (b1 - b0) * 60.0 / q0)

    def f(beat):
        i = max(0, int(np.searchsorted(starts, beat, side='right')) - 1)
        b0, q0 = marks[i]
        t = secs[i] + (beat - b0) * 60.0 / q0 if beat >= b0 else (beat - b0) * 60.0 / q0
        return t * bpm / 60.0
    return f


def align_notes(req):
    """
    Line tab notes up with the recording. The melody is matched against the sung
    pitch (vocal stem), the rest against the instruments' pitch content, with a
    time warp that keeps the tempo smooth. Each note is then snapped to the real
    onset nearby, so the timing is the performer's, not the notation's.
    """
    orig_req = req
    if req.get('tempoMap') and req.get('bpm') and len(req['tempoMap']) > 1:
        # Honour the transcription's tempo changes in the free warp: work in steady beats of the
        # main tempo, each section keeping its own length. (The beat-grid lock below counts the
        # notated beats themselves: one notated beat is one beat of the record, whatever its tempo.)
        u = uniform_beats(req['tempoMap'], float(req['bpm']))
        notes = [{**n, 't': u(n['t']), 'dur': u(n['t'] + n['dur']) - u(n['t'])} for n in req['notes']]
        req = {**req, 'notes': notes, 'barStarts': [u(b) for b in req['barStarts']] if req.get('barStarts') else None}
    mix = load(req['audio'])
    instrument = req.get('melody') == 'instrument'
    vocals = None if instrument else stem_or_mix(req, 'vocals')
    other = stem_or_mix(req, 'other')
    FR = 0.1  # seconds per audio frame in the warp

    # Audio features per 100 ms frame.
    n_a = int(len(mix) / SR / FR)
    if vocals is not None:
        m, dt = pitch_track(vocals)
        am = np.full(n_a, np.nan)
        for k in range(n_a):
            # Frames by exact time: pitch frames are 11.6 ms, warp frames 100 ms.
            seg = m[int(k * FR / dt):int((k + 1) * FR / dt)]
            voiced = seg[~np.isnan(seg)]
            if len(seg) and len(voiced) >= len(seg) * 0.5:
                am[k] = np.median(voiced)
        sung = sung_notes(m, dt)
    else:
        am = np.full(n_a, np.nan)
        sung = []
    acc = other if other is not None else mix
    hop = int(SR * FR)
    ch = librosa.feature.chroma_cqt(y=acc, sr=SR, hop_length=hop, bins_per_octave=36)[:, :n_a]
    ch = ch / (ch.max(0, keepdims=True) + 1e-9)
    if ch.shape[1] < n_a:
        ch = np.pad(ch, ((0, 0), (0, n_a - ch.shape[1])))
    onset_env = librosa.onset.onset_strength(y=acc, sr=SR, hop_length=512)
    acc_onsets = librosa.onset.onset_detect(onset_envelope=onset_env, sr=SR, hop_length=512, units='time')
    # Onset strength per warp frame (0..1), to lock picked notes to real attacks.
    of = librosa.util.sync(onset_env[None, :], np.arange(0, len(onset_env), int(round(FR * SR / 512))), aggregate=np.max)[0][:n_a]
    of = np.pad(of, (0, max(0, n_a - len(of))))
    of = of / (np.percentile(of, 98) + 1e-9)
    of = np.clip(of, 0, 1)

    notes = req['notes']
    total = max(n['t'] + n['dur'] for n in notes)
    step = 0.125
    n_s = int(np.ceil(total / step))
    sm = np.full(n_s, np.nan)  # melody (top) note per grid step
    spc = [set() for _ in range(n_s)]  # all pitch classes sounding
    attack = np.zeros(n_s)  # 1 where a (non-tied) note starts
    for n in notes:
        if not n['midi']:
            continue
        a, b = int(round(n['t'] / step)), max(int(round(n['t'] / step)) + 1, int(round((n['t'] + n['dur']) / step)))
        sm[a:b] = max(n['midi'])
        if not n.get('tied') and a < n_s:
            attack[a] = 1
        for k in range(a, min(b, n_s)):
            spc[k].update(x % 12 for x in n['midi'])

    def costs(idx):
        S = sm[idx][:, None]
        A = am[None, :]
        d = np.abs(((A - S) + 6) % 12 - 6)
        cv = np.clip(d - SLACK, 0, 3 - SLACK) / (3 - SLACK)  # a little slack: low singing drifts flat
        cv = np.where(np.isnan(A) & np.isnan(S), 0.25, cv)

        cv = np.where(~np.isnan(A) & np.isnan(S), 0.6, cv)
        # Accompaniment: how present the tab's pitch classes are.
        co = np.full((len(idx), n_a), 0.5)
        for r, i in enumerate(idx):
            if spc[i]:
                co[r] = 1 - ch[list(spc[i])].mean(0)
        if instrument:
            # A guitar part: its pitch classes in the instrument stem, plus attacks on real onsets.
            att = attack[idx][:, None]
            hit = np.where(att > 0, 1 - of[None, :], 0.0)
            rest = np.isnan(S)
            return np.where(rest, 0.35, 0.75 * co + 0.25 * hit)
        # While she sings, the sung pitch decides; in the gaps, the instruments do.
        voiced = ~np.isnan(A)
        quiet_both = np.isnan(S) & ~voiced  # a rest in the tab while nobody sings: cheap
        return np.where(voiced, (1 - W_ACC) * cv + W_ACC * co, np.where(quiet_both, 0.25, UNVOICED + 0.3 * (co - 0.5)))

    best = None
    candidates = [0.5, 0.65, 0.8, 0.95, 1.1]
    if req.get('bpm'):
        # A transcription usually states the record's real tempo: search close to it.
        b = 60.0 / float(req['bpm'])
        candidates = [b * f for f in (0.94, 0.97, 1.0, 1.03, 1.06)]
    for spb in candidates:  # seconds per tab beat to try
        k = (spb * step) / FR
        idx = np.clip((np.arange(int(n_s * k)) / k).astype(int), 0, n_s - 1)
        if len(idx) >= n_a - 5:
            continue  # this tempo makes the tab longer than the recording
        C = costs(idx)
        D, wp = librosa.sequence.dtw(C=C, subseq=True, step_sizes_sigma=np.array([[1, 1], [1, 2], [2, 1]]), weights_mul=np.array([1, 1.3, 1.3]))
        wp = wp[::-1]
        cost = float(D[-1, wp[-1, 1]] / len(idx))
        if best is None or cost < best[0]:
            best = (cost, spb, k, wp, idx, C)
    if best is None:
        span = total * 60.0 / float(req['bpm']) if req.get('bpm') else None
        raise AlignError('no tempo fits: at every tempo tried the tab (%s) is longer than the recording (%.0f s)' % ('%.0f s at %.1f bpm' % (span, float(req['bpm'])) if span else '%d beats' % total, n_a * FR))
    cost, spb, k, wp, idx, C = best
    u, first = np.unique(wp[:, 0], return_index=True)

    def warp(beat):
        return float(np.interp(beat / step * k, u, wp[first, 1])) * FR

    # A transcription at the record's own steady tempo: lock its beats onto the
    # recording's beat grid instead of warping freely (only the offset is searched).
    grid = None
    if req.get('bpm'):
        # The transcription's tempo is a reference: look for the beat near it (not at 2/3 or 1/2 of it).
        tempo, bframes, _, _ = beat_grid(mix, float(req['bpm']))
        bt = librosa.frames_to_time(bframes, sr=SR, hop_length=HOP)
        if len(bt) > 8 and abs(tempo / float(req['bpm']) - 1) < 0.06:
            g_notes = orig_req['notes']
            g_total = max(n['t'] + n['dur'] for n in g_notes)
            nb = int(np.ceil(g_total))
            beat_pcs = [set() for _ in range(nb)]
            for n in g_notes:
                if n['midi']:
                    for bb in range(int(n['t']), min(nb, int(np.ceil(n['t'] + n['dur'])))):
                        beat_pcs[bb].update(x % 12 for x in n['midi'])
            fr = lambda t: min(n_a - 1, max(0, int(t / FR)))
            best_k, best_s = 0, -1.0
            for k0 in range(-8, max(1, len(bt) - nb // 2)):
                sc, cnt = 0.0, 0
                for bb in range(0, nb, 1):
                    j = k0 + bb
                    if beat_pcs[bb] and 0 <= j < len(bt) - 1:
                        seg = ch[:, fr(bt[j]):fr(bt[j + 1]) + 1].mean(1)
                        sc += seg[list(beat_pcs[bb])].mean() - seg.mean()
                        cnt += 1
                if cnt > nb * 0.3 and sc / cnt > best_s:
                    best_k, best_s = k0, sc / cnt
            ibi = float(np.median(np.diff(bt)))

            def warp(beat, k0=best_k):  # noqa: F811
                j = k0 + beat
                i = int(np.floor(j))
                if i < 0:
                    return float(bt[0] + j * ibi)
                if i >= len(bt) - 1:
                    return float(bt[-1] + (j - (len(bt) - 1)) * ibi)
                return float(bt[i] + (j - i) * (bt[i + 1] - bt[i]))

            spb = ibi
            grid = {'offsetBeats': int(best_k), 'pitchContrast': round(float(best_s), 3)}
            # From here on, positions are notated beats again (the grid's warp counts them).
            notes, total, req = g_notes, g_total, orig_req

    # Snap each note to a real onset close to where the warp puts it.
    starts = [s[1] for s in sung]
    times, snapped = [], 0
    for n in notes:
        t = warp(n['t'])
        best_t, best_d = t, 0.18
        if n['midi'] and not n.get('tied'):
            pcs = {x % 12 for x in n['midi']}
            top = max(n['midi'])
            for (mm, a, b) in sung:
                if abs(a - t) < best_d and min(abs(((mm - top) + 6) % 12 - 6), 12) <= 1:
                    best_t, best_d = a, abs(a - t)
            if best_t == t:
                j = np.searchsorted(acc_onsets, t)
                for c in acc_onsets[max(0, j - 1):j + 1]:
                    if abs(c - t) < 0.12:
                        best_t = float(c)
            del pcs
        if best_t != t:
            snapped += 1
        times.append(best_t)
    # Keep order (a snap can't jump past a neighbour).
    for i in range(1, len(times)):
        if times[i] < times[i - 1] + 0.03:
            times[i] = max(times[i - 1] + 0.03, warp(notes[i]['t']))

    beats_per_bar = int(req.get('beatsPerBar') or 4)
    starts_b = req.get('barStarts') or list(np.arange(0, total + 1e-6, beats_per_bar))
    bars = [round(warp(b), 3) for b in starts_b]
    # Quality: share of tab notes whose pitch class is what's being sung (when singing).
    hit = tot = 0
    for n, t in zip(notes, times):
        if not n['midi'] or n.get('tied'):
            continue
        f = int(t / FR)
        if 0 <= f < n_a and not np.isnan(am[f]):
            tot += 1
            hit += abs(((am[f] - max(n['midi'])) + 6) % 12 - 6) <= 1
    near = 0
    melody = [(n, t) for n, t in zip(notes, times) if n['midi'] and not n.get('tied')]
    for n, t in melody:
        top = max(n['midi'])
        near += any(abs(a - t) < 0.25 and abs(((mm - top) + 6) % 12 - 6) <= 1 for (mm, a, b) in sung)
    # The sung pitch line, every 50 ms, so the page can draw the real phrasing.
    contour = []
    if vocals is not None:
        step_c = 0.05
        for k in range(int(len(m) * dt / step_c)):
            seg = m[int(k * step_c / dt):int((k + 1) * step_c / dt)]
            v = seg[~np.isnan(seg)]
            contour.append(round(float(np.median(v)), 1) if len(v) >= max(1, len(seg) // 2) else None)
    return {
        'times': [round(t, 3) for t in times],
        'bars': bars,
        'contour': {'dt': 0.05, 'midi': contour},
        'secondsPerBeat': spb,
        'quality': {
            'warpCost': round(cost, 3),
            'beatGrid': grid,
            'snappedToOnset': round(snapped / max(1, len(notes)), 3),
            'sungPitchMatch': round(hit / max(1, tot), 3),
            'notesWhileSinging': tot,
            'onSungNote': round(near / max(1, len(melody)), 3),
            'onsetWithin60ms': round(float(np.mean([np.min(np.abs(acc_onsets - t)) < 0.06 for n, t in melody])) if len(acc_onsets) and melody else 0, 3),
        },
    }


if __name__ == '__main__':
    req = json.load(sys.stdin)
    try:
        if req['kind'] == 'chords':
            out = align_chords(req)
        elif req['kind'] == 'notes':
            out = align_notes(req)
        else:
            raise AlignError('unknown kind')
    except AlignError as e:
        # A clean failure with the reason, never a traceback.
        print('AlignError: %s' % e, file=sys.stderr)
        sys.exit(2)
    json.dump(out, sys.stdout)
