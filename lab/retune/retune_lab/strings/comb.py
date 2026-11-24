"""Baseline: multi-pitch tracking + string assignment by playable position, harmonic-comb Wiener masks, each
group of strings shifted by its offset with the best uniform shifter, the residual left unshifted.

See _track.py (which notes, which string), _mask.py (the masks) and _common.render (the recombination)."""

from __future__ import annotations

import numpy as np

from ._common import check_args, mask_fft, render, stft, uniform_shift
from ._mask import note_masks
from ._track import Track, track_notes

NAME = "comb"
LABEL = "Per-string: pitch tracking, string by fretboard position, harmonic masks, each string shifted"
PARAMS = {"residual": "keep", "uniform": None, "prior": "fret", "tail": 12, "restore": False}
VERSION = "1"


def frames_from_tracks(tracks: list[Track], n_frames: int, group_of, tail: int = 12) -> list[list[tuple[float, int]]]:
    """Per frame [(f0, group)]: each track over its life, plus `tail` frames of release at its last pitch (the
    room keeps ringing after the tracker lets go), cut short when a new note starts on the same string."""
    out: list[list[tuple[float, int]]] = [[] for _ in range(n_frames)]
    by_string: dict[int, list[Track]] = {}
    for tr in tracks:
        by_string.setdefault(tr.string, []).append(tr)
    for s, trs in by_string.items():
        trs.sort(key=lambda t: t.start)
        for i, tr in enumerate(trs):
            nxt = trs[i + 1].start if i + 1 < len(trs) else n_frames
            g = group_of(tr)
            for k, f in enumerate(tr.f0):
                t = tr.start + k
                if t < n_frames:
                    out[t].append((f, g))
            for t in range(tr.end, min(tr.end + tail, nxt, n_frames)):
                out[t].append((tr.f0[-1], g))
    return out


def shift_strings(x: np.ndarray, sr: int, open_midi: list[int], offsets: list[int], **params) -> np.ndarray:
    p = {**PARAMS, **params}
    x, open_midi, offsets = check_args(x, open_midi, offsets)
    if len(set(offsets)) == 1 or len(x) < 2048 or not np.any(x):
        return uniform_shift(x, sr, offsets[0], p["uniform"])
    n_fft, hop = mask_fft(sr)
    X = stft(x, n_fft, hop)
    tracks = p["tracks"] if p.get("tracks") is not None else track_notes(x, sr, open_midi, hop, 2 * n_fft, prior=p["prior"])
    per_frame = frames_from_tracks(tracks, X.shape[1], lambda tr: tr.string, p["tail"])
    masks = note_masks(X, sr, n_fft, per_frame, len(open_midi))
    return render(x, sr, X, masks, offsets, hop, residual=p["residual"], uniform=p["uniform"], restore=p["restore"])
