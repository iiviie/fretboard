"""Upper bound for the mask methods: bp_comb's masks and recombination (global attack restore), built from the
true notes (onset, offset, pitch and string from the annotation) instead of a tracker. Needs the notes: never
offered to the app."""

from . import comb
from ._common import mask_fft, midi_hz
from ._track import Track

NAME = "oracle_notes"
LABEL = "oracle: harmonic masks from the true notes and strings"
ORACLE = True
CONTROL = True
NEEDS = ("notes",)
PARAMS = {"restore": True}
VERSION = "2"


def tracks_from_notes(notes, sr, hop, n_frames):
    out = []
    for n in notes:
        a = int(round(n["onset"] * sr / hop))
        b = min(n_frames, int(round(n["offset"] * sr / hop)) + 1)
        if b - a < 2:
            continue
        f = float(midi_hz(n["midi"]))
        out.append(Track(start=a, f0=[f] * (b - a), sal=[1.0] * (b - a), string=int(n["string"])))
    return out


def shift_strings(x, sr, open_midi, offsets, notes=None, **params):
    _, hop = mask_fft(sr)
    n_frames = 1 + len(x) // hop
    return comb.shift_strings(x, sr, open_midi, offsets, tracks=tracks_from_notes(notes or [], sr, hop, n_frames),
                              **{**PARAMS, **params})
