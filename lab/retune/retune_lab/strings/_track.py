"""Which notes sound when, and on which string: multi-pitch tracking for the string masks.

Used only to decide which part of the recording's spectrum belongs to which string; nothing is re-synthesised.

1. Peak spectrum: an 8192-point STFT (186 ms at 44.1 kHz, the mask STFT's hop), each frame's spectral peaks
   (parabolic-refined) above a floor (60 dB under the take's peak, 50 dB under the frame's, 6 dB over the bin's
   noise floor) placed on a 10-cent log-frequency grid, valued in dB above that floor.
2. Iterative harmonic salience (Klapuri-style estimate-and-cancel): candidate f0s from the lowest open string to
   fret 22 of the highest; salience = weighted sum over harmonics of the strongest peak near h*f0 (tolerance
   widening upwards with h for string inharmonicity). The best candidate is taken, its partials are cancelled
   down to a smooth envelope (so an octave played with it keeps what sticks out), and so on, up to six notes.
3. Tracks: detections linked frame to frame within 70 cents (bends and vibrato follow), short gaps bridged,
   tracks under ~60 ms dropped.
4. Strings: tracks that start together (a chord or strum) are assigned jointly, each to a different string that
   can play it (open ... open + 22), at the lowest cost: the fret, plus distance from where the hand has been,
   plus a penalty for cutting a note still ringing on that string. `prior="low"` adds a cost for every string
   above the lowest that can play the note (drop-tuning riffs live on the low strings).
"""

from __future__ import annotations

import itertools
from dataclasses import dataclass, field

import librosa
import numpy as np
from scipy import ndimage

from ._common import hz_midi, midi_hz

STEP = 10.0  # cents per log-grid bin
FMIN, FMAX = 30.0, 10000.0
MAX_FRET = 22
HARM_FMAX = 6000.0
N_HARM = 20
B_MAX = 3e-4  # inharmonicity allowance for the upward tolerance of high partials


@dataclass
class Track:
    start: int  # first frame
    f0: list = field(default_factory=list)  # Hz per frame
    sal: list = field(default_factory=list)
    string: int = -1
    gap: int = 0

    @property
    def end(self) -> int:  # one past the last frame
        return self.start + len(self.f0)

    @property
    def midi(self) -> float:
        head = np.asarray(self.f0[: max(3, min(len(self.f0), 12))])
        return float(np.median(hz_midi(head)))


def _grid() -> np.ndarray:
    n = int(1200 * np.log2(FMAX / FMIN) / STEP) + 1
    return FMIN * 2 ** (np.arange(n) * STEP / 1200)


def peak_spectrum(x: np.ndarray, sr: int, hop: int, n_fft: int) -> np.ndarray:
    """frames x grid bins: spectral peaks in dB above the floor, on the 10-cent log grid."""
    S = np.abs(librosa.stft(np.asarray(x, np.float32), n_fft=n_fft, hop_length=hop, window="hann", center=True))
    D = 20 * np.log10(S + 1e-10)
    gmax = D.max()
    floor = np.maximum(gmax - 60.0, D.max(axis=0, keepdims=True) - 50.0)
    if D.shape[1] >= 20:
        floor = np.maximum(floor, np.percentile(D, 20, axis=1, keepdims=True) + 6.0)
    H = D - floor
    pk = np.zeros_like(D, dtype=bool)
    pk[1:-1] = (D[1:-1] > D[:-2]) & (D[1:-1] >= D[2:]) & (H[1:-1] > 0)
    k, t = np.nonzero(pk)
    a, b, c = D[k - 1, t], D[k, t], D[k + 1, t]
    den = a - 2 * b + c
    delta = np.where(np.abs(den) > 1e-9, 0.5 * (a - c) / np.where(den == 0, 1, den), 0.0)
    f = (k + np.clip(delta, -0.5, 0.5)) * sr / n_fft
    ok = (f >= FMIN) & (f < FMAX)
    n_grid = len(_grid())
    j = np.minimum(np.round(1200 * np.log2(f[ok] / FMIN) / STEP).astype(int), n_grid - 1)
    P = np.zeros((D.shape[1], n_grid), np.float32)
    np.maximum.at(P, (t[ok], j), H[k[ok], t[ok]].astype(np.float32))
    return P


def _harm_windows(n_bins: int):
    out = []
    for h in range(1, N_HARM + 1):
        off = int(round(1200 * np.log2(h) / STEP))
        up = 2 + int(np.ceil(1200 * np.log2(np.sqrt(1 + B_MAX * h * h)) / STEP))
        out.append((h, off, 2, up))
    return out


def _salience(P: np.ndarray, cand: np.ndarray, cand_hz: np.ndarray, wins) -> tuple[np.ndarray, list]:
    """frames x candidates harmonic salience, and per harmonic the (frames x candidates) peak value it used."""
    sal = np.zeros((P.shape[0], len(cand)), np.float32)
    used = []
    for h, off, lo, up in wins:
        L = lo + up + 1
        M = ndimage.maximum_filter1d(P, size=L, axis=1, mode="constant")
        idx = cand + off - lo + L // 2
        valid = (idx < P.shape[1]) & (cand_hz * h <= HARM_FMAX)
        v = np.zeros((P.shape[0], len(cand)), np.float32)
        v[:, valid] = M[:, idx[valid]]
        used.append(v)
        sal += h ** -0.5 * v
    return sal, used


def detect(P: np.ndarray, lo_midi: float, hi_midi: float, max_poly: int = 6, rel: float = 0.25,
           abs_thr: float = 45.0) -> list[list[tuple[float, float]]]:
    """Per frame: [(midi, salience)] of the notes found, strongest first."""
    grid = _grid()
    gm = hz_midi(grid)
    cand = np.flatnonzero((gm >= lo_midi - 0.5) & (gm <= hi_midi + 0.5))
    cand_hz = grid[cand]
    wins = _harm_windows(P.shape[1])
    W = P.copy()
    nT = P.shape[0]
    out: list[list[tuple[float, float]]] = [[] for _ in range(nT)]
    first = None
    rows = np.arange(nT)
    for it in range(max_poly):
        sal, used = _salience(W, cand, cand_hz, wins)
        jb = np.argmax(sal, axis=1)
        sb = sal[rows, jb]
        if first is None:
            first = sb.copy()
        ok = (sb >= abs_thr) & (sb >= rel * first)
        if not ok.any():
            break
        # parabolic refinement of the salience peak (10-cent grid)
        jl, jr = np.maximum(jb - 1, 0), np.minimum(jb + 1, len(cand) - 1)
        a, b, c = sal[rows, jl], sb, sal[rows, jr]
        den = a - 2 * b + c
        d = np.where(np.abs(den) > 1e-9, 0.5 * (a - c) / np.where(den == 0, 1, den), 0.0)
        mid = gm[cand[jb]] + np.clip(d, -0.5, 0.5) * STEP / 100
        for t in np.flatnonzero(ok):
            out[t].append((float(mid[t]), float(sb[t])))
        # cancel the found note's partials down to a smooth envelope over neighbouring harmonics
        amps = np.stack([u[rows, jb] for u in used], axis=1)  # frames x harmonics
        padded = np.pad(amps, ((0, 0), (1, 1)), mode="edge")
        smooth = np.minimum(amps, 0.5 * (padded[:, :-2] + padded[:, 2:]) + 3.0)
        ok_rows = np.flatnonzero(ok)
        for hi, (h, off, lo, up) in enumerate(wins):
            s = smooth[ok_rows, hi]
            base = cand[jb[ok_rows]] + off
            for dj in range(-lo, up + 1):
                cols = base + dj
                inb = cols < W.shape[1]
                r, cc = ok_rows[inb], cols[inb]
                W[r, cc] = np.maximum(0.0, W[r, cc] - s[inb])
    return out


def link(dets: list[list[tuple[float, float]]], max_jump: float = 0.7, max_gap: int = 3, min_len: int = 5) -> list[Track]:
    active: list[Track] = []
    done: list[Track] = []
    for t, frame in enumerate(dets):
        taken = set()
        for m, s in sorted(frame, key=lambda d: -d[1]):
            best, bd = None, max_jump
            for i, tr in enumerate(active):
                if i in taken:
                    continue
                d = abs(hz_midi(tr.f0[-1]) - m)
                if d < bd:
                    best, bd = i, d
            f = float(midi_hz(m))
            if best is None:
                active.append(Track(start=t, f0=[f], sal=[s]))
                taken.add(len(active) - 1)
            else:
                tr = active[best]
                if tr.gap:  # bridge the gap at the last pitch
                    tr.f0 += [tr.f0[-1]] * tr.gap
                    tr.sal += [0.0] * tr.gap
                    tr.gap = 0
                tr.f0.append(f)
                tr.sal.append(s)
                taken.add(best)
        keep = []
        for i, tr in enumerate(active):
            if i not in taken:
                tr.gap += 1
            if tr.gap > max_gap:
                done.append(tr)
            else:
                keep.append(tr)
        active = keep
    done += active
    return sorted([tr for tr in done if len(tr.f0) >= min_len], key=lambda tr: tr.start)


def assign_strings(tracks: list[Track], open_midi: list[int], prior: str = "fret", together: int = 4,
                   hand_weight: float = 0.4) -> list[Track]:
    """Give each track a string (see the module doc). Mutates and returns the tracks."""
    ns = len(open_midi)
    busy: list[Track | None] = [None] * ns
    hand = 3.0
    i = 0
    tracks = sorted(tracks, key=lambda tr: tr.start)
    while i < len(tracks):
        j = i + 1
        while j < len(tracks) and tracks[j].start - tracks[i].start <= together:
            j += 1
        group = sorted(tracks[i:j], key=lambda tr: -np.mean(tr.sal))
        head, rest = group[:ns], group[ns:]

        def options(tr):
            m = tr.midi
            opts = [s for s in range(ns) if open_midi[s] - 0.5 <= m <= open_midi[s] + MAX_FRET + 0.5]
            if not opts:
                opts = [0] if m < open_midi[0] else [int(np.argmin([abs(m - o - 12) for o in open_midi]))]
            return opts

        def cost(tr, s):
            fret = tr.midi - open_midi[s]
            c = max(fret, 0.0) * 0.25 + max(-fret, 0.0) * 4
            if fret > 0.5:
                c += hand_weight * abs(fret - hand)
            if prior == "low":
                c += 3.0 * sum(1 for s2 in range(s) if open_midi[s2] - 0.5 <= tr.midi <= open_midi[s2] + MAX_FRET + 0.5)
            b = busy[s]
            if b is not None and b.end - tr.start > 6:
                c += 6.0  # cuts a note still ringing on that string
            return c

        opts = [options(tr) for tr in head]
        best, bc = None, np.inf
        for combo in itertools.product(*opts):
            if len(set(combo)) < len(combo):
                continue
            c = sum(cost(tr, s) for tr, s in zip(head, combo))
            if c < bc:
                best, bc = combo, c
        if best is None:  # more notes than distinct strings allow: greedy
            best = tuple(min(o, key=lambda s: cost(tr, s)) for tr, o in zip(head, opts))
        for tr, s in zip(head, best):
            tr.string = s
            busy[s] = tr
        for tr in rest:
            tr.string = min(options(tr), key=lambda s: cost(tr, s))
        frets = [tr.midi - open_midi[tr.string] for tr in head if tr.midi - open_midi[tr.string] > 0.5]
        if frets:
            hand = 0.6 * hand + 0.4 * float(np.mean(frets))
        i = j
    return tracks


N_POS = 16  # hand positions (index-finger fret) considered by the Viterbi assignment


def _note_cost(m: float, s: int, p: int, open_midi: list[int]) -> float:
    """Cost of playing pitch m on string s with the hand at position p (frets p-1 .. p+3 reachable)."""
    f = m - open_midi[s]
    if f < -0.5 or f > MAX_FRET + 0.5:
        return np.inf
    f = round(f)
    if f == 0:
        return 0.0 if p <= 3 else 0.3 + 0.05 * p  # open strings: the default in open position, rarer up the neck
    if p - 1 <= f <= p + 3:
        return 0.02 * f
    return 1.0 + 0.5 * (p - 1 - f if f < p - 1 else f - p - 3)


def assign_viterbi(tracks: list[Track], open_midi: list[int], together: int = 4, move: float = 0.4,
                   skip: float = 1.5, low: float = 0.0, bass: float = 0.0) -> list[Track]:
    """Strings by a Viterbi over the fretting hand's position: notes starting together (a chord) take distinct
    strings, each note costs nothing inside the hand's 4-fret box, a little on an open string, more the further
    outside the box; moving the hand costs `move` per fret; a chord that skips strings between its lowest and
    highest costs `skip` per skipped string (strums hit adjacent strings); `low` per lower string that could also
    play the note pushes notes down (drop-tuning riffs); `bass` instead costs a low-register note (below the second
    string's 7th fret) `bass` for any string but the lowest. A note landing on a string still ringing with an earlier
    note is moved to its next best string when that one is free. Mutates and returns the tracks."""
    ns = len(open_midi)
    tracks = sorted(tracks, key=lambda tr: tr.start)
    groups: list[list[Track]] = []
    i = 0
    while i < len(tracks):
        j = i + 1
        while j < len(tracks) and tracks[j].start - tracks[i].start <= together:
            j += 1
        by_sal = sorted(tracks[i:j], key=lambda tr: -np.mean(tr.sal))
        groups.append(by_sal[:ns])
        groups += [[extra] for extra in by_sal[ns:]]
        i = j
    if not groups:
        return tracks

    def lowcost(m, s):
        if bass:  # only the low register (up to the 7th fret of the second string) leans to the low string
            return bass if s > 0 and m < open_midi[1] + 7.5 and m >= open_midi[0] - 0.5 else 0.0
        return low * sum(1 for s2 in range(s) if open_midi[s2] - 0.5 <= m <= open_midi[s2] + MAX_FRET + 0.5)

    # best assignment and its cost per group and hand position
    best = []
    for g in groups:
        ms = [tr.midi for tr in g]
        opts = [[s for s in range(ns) if np.isfinite(_note_cost(m, s, 3, open_midi))] or [0] for m in ms]
        row = []
        for p in range(N_POS):
            bc, bcombo = np.inf, None
            for combo in itertools.product(*opts):
                if len(set(combo)) < len(combo):
                    continue
                c = sum(_note_cost(m, s, p, open_midi) + lowcost(m, s) for m, s in zip(ms, combo))
                if len(combo) > 1:
                    c += skip * (max(combo) - min(combo) + 1 - len(combo))
                if c < bc:
                    bc, bcombo = c, combo
            if bcombo is None:
                bcombo = tuple(o[0] for o in opts)
                bc = 50.0
            row.append((bc, bcombo))
        best.append(row)
    P = np.arange(N_POS)
    trans = move * np.abs(P[:, None] - P[None, :])
    D = np.array([best[0][p][0] for p in P]) + 0.03 * P
    back = []
    for gi in range(1, len(groups)):
        tot = D[:, None] + trans
        bp_ = np.argmin(tot, axis=0)
        back.append(bp_)
        D = tot[bp_, P] + np.array([best[gi][p][0] for p in P]) + 0.03 * P
    p = int(np.argmin(D))
    path = [p]
    for bp_ in reversed(back):
        p = int(bp_[p])
        path.append(p)
    path.reverse()
    ringing: list[Track | None] = [None] * ns
    for gi, (g, p) in enumerate(zip(groups, path)):
        combo = list(best[gi][p][1])
        for k, (tr, s) in enumerate(zip(g, combo)):
            r = ringing[s]
            if r is not None and r.end - tr.start > 6 and r not in g:
                alts = sorted((s2 for s2 in range(ns) if s2 not in combo and np.isfinite(_note_cost(tr.midi, s2, p, open_midi))
                               and (ringing[s2] is None or ringing[s2].end - tr.start <= 6)),
                              key=lambda s2: _note_cost(tr.midi, s2, p, open_midi))
                if alts and _note_cost(tr.midi, alts[0], p, open_midi) <= _note_cost(tr.midi, s, p, open_midi) + 1.5:
                    combo[k] = s = alts[0]
            tr.string = s
            ringing[s] = tr
    return tracks


def track_notes(x: np.ndarray, sr: int, open_midi: list[int], hop: int, n_fft: int, prior: str = "fret",
                **kw) -> list[Track]:
    P = peak_spectrum(x, sr, hop, n_fft)
    dets = detect(P, min(open_midi), max(open_midi) + MAX_FRET, **kw)
    return assign(link(dets), open_midi, prior)


def assign(tracks: list[Track], open_midi: list[int], prior: str) -> list[Track]:
    """prior: "fret" / "low" (greedy, assign_strings) or "viterbi" / "viterbi_low" / "viterbi_bass" (assign_viterbi)."""
    if prior.startswith("viterbi"):
        return assign_viterbi(tracks, open_midi, low=1.0 if prior.endswith("_low") else 0.0,
                              bass=0.6 if prior.endswith("_bass") else 0.0)
    return assign_strings(tracks, open_midi, prior=prior)
