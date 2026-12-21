"""Build the Retune evaluation corpus in `<main repo>/.cache/retune/corpus/`.

    uv run python -m retune_lab.corpus [--force]

Tiers (see lab/retune/README.md for sources and licences):
  A  real ground truth: passages assembled from IDMT-SMT-Guitar recordings of one real guitar, at pitch p and
     the same passage from the same guitar k frets (= k semitones) lower.
  B  physical-model ground truth: a modal string model renders the same riff in drop C# and in drop B / drop A.
  C  real recordings without ground truth: GuitarSet mic takes (with note annotations) and local htdemucs
     guitar stems (local only).
  D  laptop-mic copies of A, B and the GuitarSet items: room, laptop mic response, noise floor, mild clipping.
     Ground truth gets exactly the same degradation (same noise), after the fact.

Every item is one passage at one shift k (semitones down). The manifest lists them.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import paths
from .audio import SR, apply_chain, load_mono, rms, write_wav
from .fetch import fetch_members
from .stringmodel import Note, drop_tuning, render

CORPUS_VERSION = 3
KS = (2, 4)

IDMT_URL = "https://zenodo.org/api/records/7544110/files/IDMT-SMT-GUITAR_V2.zip/content"
IDMT_ROOT = "IDMT-SMT-GUITAR_V2/"
GS_AUDIO_URL = "https://zenodo.org/api/records/3371780/files/audio_mono-mic.zip/content"
GS_ANN_URL = "https://zenodo.org/api/records/3371780/files/annotation.zip/content"

IDMT_GUITARS = {"AR": "Aristides 010", "FS": "Fender Strat", "LP": "Gibson Les Paul"}
IDMT_SEQ_STRINGS = ["E", "A", "D"]  # low E, A, D string sequences (frets 0-20)
IDMT_CHORD_SETS = ["Ibanez Power Strat Clean Bridge HU Chords", "Fender Strat Clean Neck SC Chords"]
IDMT_CHORDS = ["1-E1-Major", "2-E1-Minor", "3-A2-Major", "4-A2-Minor"]
IDMT_CHORD_POS = [1, 3, 5, 7]

GS_FILES = [
    ("04_Rock1-90-C#_solo", 2.0),
    ("03_Rock1-90-C#_comp", 1.0),
    ("00_SS3-84-Bb_comp", 1.0),
    ("02_Funk3-98-A_solo", 2.0),
]
GS_LEN = 7.0

STEM_PREFS = ["nirvana-the-man-who-sold-the-world", "arctic-monkeys-do-i-wanna-know", "chris-isaak-wicked-game"]
STEM_LEN = 7.0


# --------------------------------------------------------------------------------------------- downloads


def idmt_members() -> list[str]:
    m = []
    for g in IDMT_GUITARS:
        for s in IDMT_SEQ_STRINGS:
            m += [f"{IDMT_ROOT}dataset2/audio/{g}_{s}_fret_0-20.wav", f"{IDMT_ROOT}dataset2/annotation/{g}_{s}_fret_0-20.xml"]
    for cs in IDMT_CHORD_SETS:
        for c in IDMT_CHORDS:
            for p in IDMT_CHORD_POS:
                m += [f"{IDMT_ROOT}dataset1/{cs}/audio/{c} {p:02d}.wav", f"{IDMT_ROOT}dataset1/{cs}/annotation/{c} {p:02d}.xml"]
    return m


def fetch_sources(skip_download: bool = False) -> dict[str, bool]:
    got = {"idmt": False, "guitarset": False}
    src = paths.sources_dir()
    for name, fn in (("idmt", _fetch_idmt), ("guitarset", _fetch_guitarset)):
        try:
            if skip_download and not (src / name / ".complete").exists():
                continue
            fn(src / name)
            (src / name / ".complete").write_text(time.strftime("%Y-%m-%d"))
            got[name] = True
        except Exception as e:  # network down, dataset moved: carry on with what we have
            print(f"  ! could not fetch {name}: {e}")
    return got


def _fetch_idmt(dest: Path) -> None:
    print("IDMT-SMT-Guitar (CC BY-NC-ND 4.0), selected files only")
    fetch_members(IDMT_URL, idmt_members(), dest, strip=IDMT_ROOT)


def _fetch_guitarset(dest: Path) -> None:
    print("GuitarSet (CC BY 4.0), selected files only")
    fetch_members(GS_AUDIO_URL, [f"{n}_mic.wav" for n, _ in GS_FILES], dest / "audio_mono-mic")
    fetch_members(GS_ANN_URL, [f"{n}.jams" for n, _ in GS_FILES], dest / "annotation")


# --------------------------------------------------------------------------------------------- helpers


@dataclass
class Passage:
    pid: str
    tier: str
    desc: str
    src: np.ndarray
    gts: dict[int, np.ndarray]  # k -> ground truth
    notes: list[dict]  # onset/offset (s), midi at the source pitch, flags
    mono: bool
    voice: str = ""
    local_only: bool = False


def _fade(seg: np.ndarray, n_fade: int) -> np.ndarray:
    seg = seg.copy()
    n_fade = min(n_fade, len(seg))
    if n_fade > 0:
        seg[-n_fade:] *= np.linspace(1, 0, n_fade, dtype=np.float32)
    return seg


def refine_attack(x: np.ndarray, sr: int, t_annot: float) -> int:
    """Sample index of the pick attack near an annotated onset (same rule for source and ground truth)."""
    a = max(0, int((t_annot - 0.06) * sr))
    b = min(len(x), int((t_annot + 0.15) * sr))
    w = np.abs(x[a:b])
    k = max(1, int(0.001 * sr))
    env = np.convolve(w, np.ones(k) / k, mode="same")
    if env.max() <= 0:
        return int(t_annot * sr)
    i = int(np.argmax(env >= 0.25 * env.max()))
    return a + i


def _read_idmt_xml(path: Path) -> list[dict]:
    root = ET.parse(path).getroot()
    ev = []
    for e in root.iter("event"):
        ev.append({c.tag: c.text for c in e})
    return [
        {
            "onset": float(d["onsetSec"]),
            "offset": float(d["offsetSec"]),
            "pitch": int(float(d["pitch"])),
            "fret": int(float(d["fretNumber"])),
            "string": int(float(d["stringNumber"])),
        }
        for d in ev
    ]


class IdmtSequence:
    """One IDMT dataset2 recording: a single string played fret 0..20, one note at a time."""

    def __init__(self, root: Path, guitar: str, string: str):
        self.x = load_mono(root / f"dataset2/audio/{guitar}_{string}_fret_0-20.wav")
        self.events = sorted(_read_idmt_xml(root / f"dataset2/annotation/{guitar}_{string}_fret_0-20.xml"), key=lambda e: e["onset"])
        self.by_fret = {e["fret"]: i for i, e in enumerate(self.events)}

    def note(self, fret: int) -> tuple[np.ndarray, int]:
        i = self.by_fret[fret]
        e = self.events[i]
        att = refine_attack(self.x, SR, e["onset"])
        end = len(self.x)
        if i + 1 < len(self.events):
            end = refine_attack(self.x, SR, self.events[i + 1]["onset"]) - int(0.015 * SR)
        start = att - int(0.002 * SR)
        return self.x[start:end], e["pitch"]


def _norm_note(seg: np.ndarray, vel: float) -> np.ndarray:
    head = seg[: int(0.25 * SR)]
    return seg * (vel * 0.12 / max(rms(head), 1e-6))


def _place(out: np.ndarray, seg: np.ndarray, t: float, dur: float | None) -> None:
    s = int(round(t * SR)) - int(0.002 * SR)
    if dur is not None:
        seg = _fade(seg[: int((dur + 0.002) * SR)], int(0.015 * SR))
    e = min(len(out), s + len(seg))
    out[s:e] += seg[: e - s]


# --------------------------------------------------------------------------------------------- tier A

E8 = 60 / 112 / 2  # an eighth note at 112 bpm

RIFF_SINGLE = [  # (start in eighths, string, fret, length in eighths)
    (0, "E", 7, 2), (2, "E", 5, 1), (3, "E", 8, 1), (4, "E", 7, 2), (6, "A", 5, 1), (7, "A", 7, 1),
    (8, "E", 10, 3), (11, "E", 8, 1), (12, "E", 7, 4),
]
RIFF_POWER = [(0, 5, 2), (2, 5, 1), (3, 5, 1), (4, 8, 2), (6, 7, 2), (8, 10, 3), (11, 8, 1), (12, 7, 4)]  # root fret on E
LEAD_IN = 0.4


def tier_a(src_root: Path) -> list[Passage]:
    out: list[Passage] = []
    root = src_root / "idmt"
    if not (root / ".complete").exists():
        return out
    for g, gname in IDMT_GUITARS.items():
        seqs = {s: IdmtSequence(root, g, s) for s in IDMT_SEQ_STRINGS}
        length = LEAD_IN + 16 * E8 + 0.9
        # single-note riff on the low E and A strings
        takes = {0: np.zeros(int(length * SR), np.float32), **{k: np.zeros(int(length * SR), np.float32) for k in KS}}
        notes = []
        for j, (b, s, f, ln) in enumerate(RIFF_SINGLE):
            t, dur = LEAD_IN + b * E8, ln * E8 - 0.01
            vel = 0.9 if b % 4 == 0 else 0.7
            last = j == len(RIFF_SINGLE) - 1
            for k in takes:
                seg, pitch = seqs[s].note(f - k)
                _place(takes[k], _norm_note(seg, vel), t, None if last else dur)
                if k == 0:
                    notes.append({"onset": t, "offset": t + dur, "midi": pitch, "string": s, "fret": f})
        out.append(Passage(f"idmt_{g}_riff", "A", f"{gname}: single-note riff, low E/A strings", takes[0], {k: takes[k] for k in KS}, notes, True))
        # power chords: root on E, fifth and octave on A and D (all from the same guitar)
        takes = {0: np.zeros(int(length * SR), np.float32), **{k: np.zeros(int(length * SR), np.float32) for k in KS}}
        notes = []
        for j, (b, f, ln) in enumerate(RIFF_POWER):
            t, dur = LEAD_IN + b * E8, ln * E8 - 0.01
            last = j == len(RIFF_POWER) - 1
            for k in takes:
                for d, (s, ff) in enumerate([("E", f), ("A", f + 2), ("D", f + 2)]):
                    seg, pitch = seqs[s].note(ff - k)
                    _place(takes[k], _norm_note(seg, 0.6), t + 0.006 * d, None if last else dur)
                    if k == 0:
                        notes.append({"onset": t + 0.006 * d, "offset": t + dur, "midi": pitch, "string": s, "fret": ff})
        out.append(Passage(f"idmt_{g}_power", "A", f"{gname}: power chords (root, fifth, octave)", takes[0], {k: takes[k] for k in KS}, notes, False))

        # a real player's phrasing: isolated real notes of this guitar placed at GuitarSet's annotated onsets
        gsp = _gs_phrase(src_root, seqs, g, gname)
        if gsp is not None:
            out.append(gsp)

    # barre chords from dataset1 (each chord a separate strum at position p and p-k)
    for cs in IDMT_CHORD_SETS:
        tag = "ibanez" if "Ibanez" in cs else "fender"
        seq = [("1-E1-Major", 5), ("2-E1-Minor", 7), ("4-A2-Minor", 7), ("3-A2-Major", 5)]
        step = 1.15
        length = LEAD_IN + step * len(seq) + 1.0
        takes = {k: np.zeros(int(length * SR), np.float32) for k in (0, *KS)}
        notes = []
        for j, (c, pos) in enumerate(seq):
            t = LEAD_IN + j * step
            last = j == len(seq) - 1
            for k in takes:
                stem = root / f"dataset1/{cs}/audio/{c} {pos - k:02d}.wav"
                x = load_mono(stem)
                ev = _read_idmt_xml(root / f"dataset1/{cs}/annotation/{c} {pos - k:02d}.xml")
                first = min(e["onset"] for e in ev)
                att = refine_attack(x, SR, first)
                seg = x[att - int(0.002 * SR) :]
                seg = seg * (0.25 / max(rms(seg[: int(0.5 * SR)]), 1e-6))
                _place(takes[k], seg, t, None if last else step - 0.03)
                if k == 0:
                    for e in ev:
                        notes.append({"onset": t + e["onset"] - first, "offset": t + step - 0.03, "midi": e["pitch"], "fret": e["fret"]})
        out.append(Passage(f"idmt_{tag}_chords", "A", f"{cs.replace(' Chords', '')}: barre chords (strummed)", takes[0], {k: takes[k] for k in KS}, notes, False))
    return out


GS_PHRASE = {"AR": ("04_Rock1-90-C#_solo", 2.0), "FS": ("02_Funk3-98-A_solo", 2.0), "LP": ("04_Rock1-90-C#_solo", 9.0)}
SEQ_OPEN = {"E": 40, "A": 45, "D": 50}


def _gs_phrase(src_root: Path, seqs: dict, g: str, gname: str) -> Passage | None:
    """GuitarSet solo timing and pitches, played back with this IDMT guitar's real notes at p and p-k."""
    gs = src_root / "guitarset"
    if not (gs / ".complete").exists():
        return None
    name, t0 = GS_PHRASE[g]
    ann = _gs_notes(gs / "annotation" / f"{name}.jams", t0, GS_LEN)
    length = GS_LEN + 0.6
    takes = {k: np.zeros(int(length * SR), np.float32) for k in (0, *KS)}
    notes = []
    last_on = -1.0
    for a in ann:
        m = int(round(a["midi"]))
        if a["onset"] - last_on < 0.06:  # keep it monophonic: drop notes landing on top of the last one
            continue
        # the highest of the E/A/D strings (lowest fret) that can play m and m-max(k) a fret above the nut
        cand = [(s, m - o) for s, o in SEQ_OPEN.items() if max(KS) + 1 <= m - o <= 20 + min(0, min(KS))]
        if not cand:
            continue
        s, f = cand[-1]
        nxt = next((b["onset"] for b in ann if b["onset"] > a["onset"] + 0.06), None)
        dur = min(a["offset"], nxt if nxt is not None else 1e9) - a["onset"] - 0.01
        if dur < 0.05:
            continue
        t = a["onset"] + 0.3
        for k in takes:
            seg, pitch = seqs[s].note(f - k)
            _place(takes[k], _norm_note(seg, 0.8), t, dur)
        notes.append({"onset": t, "offset": t + dur, "midi": m, "string": s, "fret": f})
        last_on = a["onset"]
    if len(notes) < 6:
        return None
    return Passage(f"idmt_{g}_gsphrase", "A", f"{gname}: real notes at GuitarSet {name} onsets/pitches", takes[0], {k: takes[k] for k in KS}, notes, True)


# --------------------------------------------------------------------------------------------- tier B


def _riff_b(name: str) -> tuple[list[Note], float, str, str]:
    q = 60 / 150  # quarter at 150 bpm
    s16 = q / 4
    n: list[Note] = []
    if name == "chugs":
        t = 0.3
        # palm-muted open-string 16ths with accented one-finger power chords (strings 0-2 at one fret)
        pattern = ["m", "m", "m", "m", "c0", "m", "m", "c3", "m", "m", "m", "m", "c5", "-", "c3", "-"] * 2
        for i, p in enumerate(pattern):
            ti = t + i * s16
            if p == "m":
                n.append(Note(ti, 0, 0, dur=s16 - 0.01, vel=0.75 + 0.15 * (i % 4 == 0), mute=True))
            elif p.startswith("c"):
                f = int(p[1:])
                for s in range(3):
                    n.append(Note(ti + 0.004 * s, s, f, dur=2 * s16 - 0.01, vel=0.9))
        return n, t + len(pattern) * s16 + 0.6, "dist", "palm-muted chugs with power-chord accents, distorted"
    if name == "power":
        t = 0.3
        seq = [(0, 0, 2), (2, 5, 1), (3, 3, 1), (4, 7, 2), (6, 5, 2)]  # (beat, fret, beats)
        for b, f, ln in seq:
            for s in range(3):
                n.append(Note(t + b * q + 0.005 * s, s, f, dur=ln * q - 0.02, vel=0.9))
        # a gap of silence, then a ringing chord
        for s in range(3):
            n.append(Note(t + 9 * q + 0.005 * s, s, 3, dur=None, vel=0.85))
        return n, t + 9 * q + 1.6, "dist", "ringing drop power chords with a silent gap, distorted"
    if name == "single":
        t = 0.3
        e8 = q / 2
        seq = [(0, 0, 0, 2), (2, 0, 3, 1), (3, 0, 5, 1), (4, 1, 3, 2), (6, 1, 5, 1), (7, 0, 5, 1), (8, 0, 7, 2), (10, 0, 5, 2)]
        for b, s, f, ln in seq:
            n.append(Note(t + b * e8, s, f, dur=ln * e8 - 0.015, vel=0.8))
        # slide 5 -> 7 on the low string, then a bend on the third string
        n.append(Note(t + 12 * e8, 0, 5, dur=3 * e8, vel=0.85, slide=(0.12, 0.12, 7), meta={"glide": True}))
        n.append(Note(t + 16 * e8, 2, 7, dur=4 * e8, vel=0.85, bend=(0.1, 0.2, 2.0), meta={"bend": True}))
        return n, t + 20 * e8 + 0.8, "clean", "single-note riff with a slide and a bend, clean amp"
    if name == "open":
        t = 0.3
        shapes = [[0, 0, 0, 2, 3, 2], [3, 3, 3, 2, 0, 0], [5, 5, 5, 5, 3, 3], [0, 2, 2, 1, 0, 0]]  # frets per string, low first
        strum = [(0, 0, "d"), (1, 0, "d"), (1.5, 0, "u"), (2, 1, "d"), (3, 1, "d"), (3.5, 1, "u"), (4, 2, "d"), (5, 2, "d"), (6, 3, "d"), (7, 3, "d")]
        for b, c, d in strum:
            order = range(6) if d == "d" else range(5, 1, -1)
            for j, s in enumerate(order):
                n.append(Note(t + b * q + 0.012 * j, s, shapes[c][s], dur=None, vel=0.7 if d == "d" else 0.5))
        return n, t + 8 * q + 1.2, "acoustic", "strummed open chords through a fixed acoustic body"
    if name == "lead":
        t = 0.5  # starts after silence
        e8 = q / 2
        seq = [(0, 3, 5, 2), (2, 3, 7, 1), (3, 4, 5, 1), (4, 4, 8, 2), (6, 5, 5, 2)]
        for b, s, f, ln in seq:
            n.append(Note(t + b * e8, s, f, dur=ln * e8 - 0.015, vel=0.8))
        n.append(Note(t + 8 * e8, 4, 8, dur=4 * e8, vel=0.9, bend=(0.05, 0.15, 2.0), release_bend=0.8, meta={"bend": True}))
        # silence (both hands muted), then a vibrato note
        n.append(Note(t + 16 * e8, 5, 8, dur=5 * e8, vel=0.85, vibrato=(0.25, 5.5, 0.35), meta={"vibrato": True}))
        n.append(Note(t + 22 * e8, 4, 10, dur=2 * e8, vel=0.8, slide=(0.0, 0.08, 8), meta={"glide": True}))
        return n, t + 24 * e8 + 0.9, "od", "lead line: bends, vibrato, slide and a silent gap, overdrive"
    raise KeyError(name)


B_RIFFS = ["chugs", "power", "single", "open", "lead"]
B_MONO = {"single", "lead"}


def tier_b() -> list[Passage]:
    out = []
    for i, name in enumerate(B_RIFFS):
        notes, length, voice, desc = _riff_b(name)
        src = render(notes, drop_tuning(0), length, voice, seed=1000 + i)
        gts = {k: render(notes, drop_tuning(k), length, voice, seed=1000 + i) for k in KS}
        ann = []
        tuning = drop_tuning(0)
        for nt in notes:
            ann.append({
                "onset": nt.t, "offset": nt.t + (nt.dur if nt.dur is not None else length - nt.t),
                "midi": tuning[nt.string] + nt.fret, "string": nt.string, "fret": nt.fret,
                "steady": not (nt.bend or nt.slide or nt.vibrato), "mute": nt.mute,
            })
        out.append(Passage(f"model_{name}", "B", desc, src, gts, ann, name in B_MONO, voice=voice))
    return out


# --------------------------------------------------------------------------------------------- tier C


def _gs_notes(jams_path: Path, t0: float, length: float) -> list[dict]:
    j = json.loads(jams_path.read_text())
    notes = []
    for a in j["annotations"]:
        if a["namespace"] != "note_midi":
            continue
        s = a.get("annotation_metadata", {}).get("data_source")
        for d in a["data"]:
            on, du, v = d["time"], d["duration"], d["value"]
            if t0 <= on < t0 + length - 0.05:
                notes.append({"onset": on - t0, "offset": min(on + du, t0 + length) - t0, "midi": float(v), "string": s})
    return sorted(notes, key=lambda n: n["onset"])


def _is_mono(notes: list[dict]) -> bool:
    if not notes:
        return False
    overl = sum(1 for a, b in zip(notes, notes[1:]) if b["onset"] < a["offset"] - 0.05)
    return overl <= 0.15 * len(notes)


def tier_c(src_root: Path) -> list[Passage]:
    out = []
    gs = src_root / "guitarset"
    if (gs / ".complete").exists():
        for name, t0 in GS_FILES:
            x = load_mono(gs / "audio_mono-mic" / f"{name}_mic.wav", start=t0, dur=GS_LEN)
            notes = _gs_notes(gs / "annotation" / f"{name}.jams", t0, GS_LEN)
            pid = "gs_" + re.sub(r"[^A-Za-z0-9]+", "_", name).strip("_").lower()
            out.append(Passage(pid, "C", f"GuitarSet mic: {name} (acoustic, {t0:.0f}-{t0 + GS_LEN:.0f} s)", x, {}, notes, _is_mono(notes)))
    sd = paths.stems_dir()
    if sd.exists():
        songs = [s for s in STEM_PREFS if (sd / s / "guitar.flac").exists()]
        songs += sorted(p.name for p in sd.iterdir() if (p / "guitar.flac").exists() and p.name not in songs)
        for song in songs[:3]:
            x = load_mono(sd / song / "guitar.flac")
            hop = SR // 2
            frames = np.array([rms(x[i : i + hop]) for i in range(0, len(x) - hop, hop)])
            w = int(STEM_LEN * 2)
            if len(frames) <= w:
                continue
            score = np.array([np.percentile(frames[i : i + w], 20) for i in range(len(frames) - w)])
            i0 = int(np.argmax(score))
            seg = x[i0 * hop : i0 * hop + int(STEM_LEN * SR)]
            out.append(Passage(f"stem_{song}", "C", f"htdemucs guitar stem: {song} @ {i0 * 0.5:.1f} s (local only)", seg, {}, [], False, local_only=True))
    return out


# --------------------------------------------------------------------------------------------- tier D


def laptop_mic(x: np.ndarray, seed: int, gain: float | None = None) -> tuple[np.ndarray, float]:
    """Room + laptop mic + noise floor + mild clipping. Deterministic for a seed; returns (y, input gain).

    Pass the source's gain when degrading its ground truth so both go through the identical chain."""
    rng = np.random.default_rng(seed)
    n_ir = int(0.5 * SR)
    t = np.arange(n_ir) / SR
    tail = rng.normal(0, 1, n_ir) * np.exp(-6.9 * t / 0.45)  # RT60 0.45 s, a small untreated room
    tail = apply_chain(tail, [("lowpass", 5000, 0.707)])
    ir = np.zeros(n_ir)
    ir[0] = 1.0
    for d, a in ((0.0031, 0.5), (0.0047, 0.4), (0.0083, 0.3), (0.0121, 0.25), (0.0173, 0.2)):
        ir[int(d * SR)] += a * (1 if rng.random() > 0.5 else -1)
    ir += 0.06 * tail / np.max(np.abs(tail))
    from scipy.signal import fftconvolve

    y = fftconvolve(x, ir)[: len(x)].astype(np.float32)
    # laptop mic: no low end, a presence bump, early top roll-off, a boxy dip
    y = apply_chain(y, [
        ("highpass", 180, 0.707), ("highpass", 180, 0.707), ("peak", 3200, 1.2, 5.0),
        ("peak", 700, 1.5, -3.0), ("lowpass", 11000, 0.707), ("lowpass", 11000, 0.707),
    ])
    # noise floor: pink-ish hiss at about -52 dBFS plus faint mains hum (both stay put; they are not pitched playing)
    nn = len(y)
    white = rng.normal(0, 1, nn)
    pink = apply_chain(white, [("lowpass", 1500, 0.5)]) * 0.6 + white * 0.15
    pink = pink / (rms(pink) + 1e-9) * 10 ** (-52 / 20)
    hum = 10 ** (-62 / 20) * np.sin(2 * np.pi * 50 * np.arange(nn) / SR + 0.3)
    if gain is None:
        gain = 1.0 / max(np.percentile(np.abs(y), 99.95), 1e-6)  # the loudest 0.05% hits the converter's ceiling
    y = y * gain + pink + hum
    y = np.tanh(1.5 * y) / np.tanh(1.5)  # soft, then hard ceiling: mild clipping
    y = np.clip(y, -0.98, 0.98) * 0.7
    return y.astype(np.float32), float(gain)


def tier_d(passages: list[Passage]) -> list[Passage]:
    out = []
    for i, p in enumerate(passages):
        if p.tier not in ("A", "B") and not p.pid.startswith("gs_"):
            continue
        seed = 7000 + i
        y, g = laptop_mic(p.src, seed)
        gts = {k: laptop_mic(gt, seed, gain=g)[0] for k, gt in p.gts.items()}
        out.append(Passage(f"lap_{p.pid}", "D", f"laptop-mic copy of {p.pid}", y, gts, p.notes, p.mono, voice=p.voice))
    return out


# --------------------------------------------------------------------------------------------- build


def build(force: bool = False, skip_download: bool = False) -> dict:
    cdir = paths.corpus_dir()
    man_path = cdir / "manifest.json"
    if man_path.exists() and not force:
        man = json.loads(man_path.read_text())
        if man.get("version") == CORPUS_VERSION:
            return man
    t0 = time.time()
    fetch_sources(skip_download)
    src_root = paths.sources_dir()
    print("building tier A (IDMT ground truth)")
    pa = tier_a(src_root)
    print("building tier B (string model)")
    pb = tier_b()
    print("building tier C (GuitarSet, stems)")
    pc = tier_c(src_root)
    print("building tier D (laptop-mic copies)")
    pd = tier_d(pa + pb + pc)
    allp = pa + pb + pc + pd

    if cdir.exists():
        shutil.rmtree(cdir)
    items = []
    for p in allp:
        # keep every take below clipping with one gain per passage (source and its ground truths alike)
        peak = max([np.max(np.abs(p.src))] + [np.max(np.abs(g)) for g in p.gts.values()])
        gain = 0.7 / peak if p.tier in ("A", "B") else (0.9 / peak if peak > 0.9 else 1.0)
        d = cdir / p.tier / p.pid
        write_wav(d / "input.wav", p.src * gain)
        for k, gt in p.gts.items():
            write_wav(d / f"gt_k{k}.wav", gt * gain)
        (d / "notes.json").write_text(json.dumps(p.notes))
        for k in KS:
            items.append({
                "id": f"{p.tier}/{p.pid}/k{k}",
                "tier": p.tier,
                "passage": p.pid,
                "k": k,
                "desc": p.desc,
                "input": f"{p.tier}/{p.pid}/input.wav",
                "gt": f"{p.tier}/{p.pid}/gt_k{k}.wav" if k in p.gts else None,
                "notes": f"{p.tier}/{p.pid}/notes.json",
                "mono": p.mono,
                "n_notes": len(p.notes),
                "seconds": round(len(p.src) / SR, 2),
                "local_only": p.local_only,
            })
    size = sum(f.stat().st_size for f in cdir.rglob("*") if f.is_file())
    man = {"version": CORPUS_VERSION, "sr": SR, "ks": list(KS), "items": items, "bytes": size, "built_s": round(time.time() - t0, 1)}
    man_path.write_text(json.dumps(man, indent=1))
    print(f"corpus: {len(allp)} passages, {len(items)} items, {size / 1e6:.1f} MB, {time.time() - t0:.0f} s -> {cdir}")
    return man


def load_manifest() -> dict:
    return build(force=False)


# --------------------------------------------------------------------------------------------- shifting up

UP_VERSION = 1
UP_KS = (-1, -2)  # k < 0: the same passage really played |k| semitones *higher* (the app also shifts up)


def build_up(force: bool = False) -> dict:
    """A small side corpus for upward shifts, in `<cache>/corpus_up/`: tiers A (riff, power chords, GuitarSet
    phrase; the barre-chord sets only have positions 1-7 cached) and B with ground truth k = -1, -2, and their
    laptop-mic copies. Built by the same code with KS swapped, so the main corpus and its cached outputs are
    untouched. Items carry "corpus": "corpus_up"."""
    global KS, IDMT_CHORD_SETS
    cdir = paths.cache_dir() / "corpus_up"
    man_path = cdir / "manifest.json"
    if man_path.exists() and not force:
        man = json.loads(man_path.read_text())
        if man.get("version") == UP_VERSION:
            return man
    t0 = time.time()
    fetch_sources(skip_download=True)
    saved = KS, IDMT_CHORD_SETS
    KS, IDMT_CHORD_SETS = UP_KS, []
    try:
        pa, pb = tier_a(paths.sources_dir()), tier_b()
        allp = pa + pb + tier_d(pa + pb)
    finally:
        KS, IDMT_CHORD_SETS = saved
    if cdir.exists():
        shutil.rmtree(cdir)
    items = []
    for p in allp:
        peak = max([np.max(np.abs(p.src))] + [np.max(np.abs(g)) for g in p.gts.values()])
        gain = 0.7 / peak if p.tier in ("A", "B") else (0.9 / peak if peak > 0.9 else 1.0)
        d = cdir / p.tier / p.pid
        write_wav(d / "input.wav", p.src * gain)
        for k, gt in p.gts.items():
            write_wav(d / f"gt_k{k}.wav", gt * gain)
        (d / "notes.json").write_text(json.dumps(p.notes))
        for k in UP_KS:
            items.append({
                "id": f"{p.tier}/{p.pid}/k{k}", "tier": p.tier, "passage": p.pid, "k": k, "desc": p.desc,
                "input": f"{p.tier}/{p.pid}/input.wav", "gt": f"{p.tier}/{p.pid}/gt_k{k}.wav",
                "notes": f"{p.tier}/{p.pid}/notes.json", "mono": p.mono, "n_notes": len(p.notes),
                "seconds": round(len(p.src) / SR, 2), "local_only": p.local_only, "corpus": "corpus_up",
            })
    man = {"version": UP_VERSION, "sr": SR, "ks": list(UP_KS), "items": items, "built_s": round(time.time() - t0, 1)}
    man_path.write_text(json.dumps(man, indent=1))
    print(f"corpus_up: {len(allp)} passages, {len(items)} items, {time.time() - t0:.0f} s -> {cdir}")
    return man


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--force", action="store_true", help="rebuild even if the manifest is current")
    ap.add_argument("--offline", action="store_true", help="don't download; build from what is cached")
    a = ap.parse_args()
    man = build(force=a.force, skip_download=a.offline)
    from collections import Counter

    c = Counter(i["tier"] for i in man["items"])
    print("items per tier:", dict(sorted(c.items())))


if __name__ == "__main__":
    main()
