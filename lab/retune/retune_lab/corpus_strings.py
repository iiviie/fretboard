"""The per-string corpus: takes whose strings move by different amounts, with ground truth where it can exist.

    uv run python -m retune_lab.corpus_strings [--force] [--offline]

Built into `<cache>/corpus_strings/` next to the uniform corpus (same sources directory). Every item is one take
in a source tuning (`open`, low string first) and one per-string shift (`offsets`, a named case):

  B  modal string model (stringmodel.py): the same performance rendered with each string's open pitch moved by
     its own offset. Exact ground truth. Riffs from the uniform corpus plus standard power chords and ringing
     arpeggios (strings overlapping in pitch and time). Per-string stems (each string rendered alone through the
     same voice) for the stem oracle; with a distorted voice their sum is not the mix.
  I  real notes of three IDMT-SMT-Guitar guitars (all six strings, frets 0-20): barre chords, a low-string riff
     and arpeggios assembled from single notes on known strings. Ground truth: every note on a moved string
     replaced by the same string's recording k frets higher or lower. Stems exact. CC BY-NC-ND: local use only.
  G  GuitarSet hexaphonic pickup (debleeded): input = the six string channels summed; reference = each channel
     shifted by its own offset with the default uniform shifter, summed (gt_kind "hexref": a reference made with
     a shifter, not a real retuned take). The stems are the channels, so the stem oracle equals the reference.
  M  GuitarSet microphone takes of the same excerpts: no ground truth; per-string pitch against annotations.
  D  laptop-mic copies of B, I and G (corpus.laptop_mic), the ground truth through the identical chain.

Cases (offsets per string, low first; source tuning standard E2 A2 D3 G3 B3 E4 unless said):
  dropD   -2  0  0  0  0  0      the commonest: only the low string moves
  dadgad  -2  0  0  0 -2 -2
  openG   -2 -2  0  0  0 -2
  mixed   -2 -1  0  0  0 +1      arbitrary custom, one string up
  cstd    -1 -3 -3 -3 -3 -3      drop C# -> C standard (source tuning drop C#)
  up      +2  0  0  0  0  0      drop D -> standard (source tuning drop D; IDMT: standard, low string up)
  uniform -2 -2 -2 -2 -2 -2      sanity: equal offsets are the uniform shift
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from . import paths
from .audio import SR, load_mono, rms, write_wav
from .corpus import (IDMT_ROOT, IDMT_URL, GS_ANN_URL, GS_AUDIO_URL, LEAD_IN, _fade, _gs_notes, _norm_note, _riff_b,
                     IdmtSequence, laptop_mic)
from .fetch import fetch_members
from .stringmodel import Note, render

VERSION = 1

STD = [40, 45, 50, 55, 59, 64]
DROP_D = [38, 45, 50, 55, 59, 64]
DROP_CS = [37, 44, 49, 54, 58, 63]

CASES = {
    "dropD": (STD, [-2, 0, 0, 0, 0, 0]),
    "dadgad": (STD, [-2, 0, 0, 0, -2, -2]),
    "openG": (STD, [-2, -2, 0, 0, 0, -2]),
    "mixed": (STD, [-2, -1, 0, 0, 0, 1]),
    "cstd": (DROP_CS, [-1, -3, -3, -3, -3, -3]),
    "up": (DROP_D, [2, 0, 0, 0, 0, 0]),
    "uniform": (STD, [-2, -2, -2, -2, -2, -2]),
}

GS_HEX_URL = "https://zenodo.org/api/records/3371780/files/audio_hex-pickup_debleeded.zip/content"
GS_EXCERPTS = [  # (GuitarSet take, start s, cases)
    ("03_Rock1-90-C#_comp", 1.0, ["dropD", "dadgad"]),
    ("00_SS3-84-Bb_comp", 1.0, ["dropD", "mixed"]),
    ("01_BN1-129-Eb_comp", 2.0, ["dropD", "openG"]),
    ("05_Jazz2-110-Bb_comp", 2.0, ["dadgad", "mixed"]),
    ("04_Rock1-90-C#_solo", 2.0, ["dropD", "mixed"]),
    ("02_Funk3-98-A_solo", 2.0, ["dropD", "dadgad"]),
]
GS_LEN = 7.0
IDMT_STRINGS = ["E", "A", "D", "G", "B", "E1"]  # dataset2 names, low string first
IDMT_GUITARS = ["AR", "FS", "LP"]


@dataclass
class Item:
    pid: str
    tier: str
    case: str
    desc: str
    open: list
    offsets: list
    src: np.ndarray
    gt: np.ndarray | None
    notes: list
    stems: np.ndarray | None = None  # strings x samples
    gt_kind: str = "exact"
    mono: bool = False
    voice: str = ""
    extra: dict = field(default_factory=dict)


# --------------------------------------------------------------------------------------------- sources


def fetch(skip_download: bool = False) -> dict:
    src = paths.sources_dir()
    got = {}
    try:
        d = src / "idmt_strings"
        if not (skip_download and not (d / ".complete").exists()):
            members = []
            for g in IDMT_GUITARS:
                for s in IDMT_STRINGS:
                    members += [f"{IDMT_ROOT}dataset2/audio/{g}_{s}_fret_0-20.wav", f"{IDMT_ROOT}dataset2/annotation/{g}_{s}_fret_0-20.xml"]
            print("IDMT-SMT-Guitar (CC BY-NC-ND 4.0): all six strings of three guitars")
            fetch_members(IDMT_URL, members, d, strip=IDMT_ROOT)
            (d / ".complete").write_text(time.strftime("%Y-%m-%d"))
        got["idmt"] = (d / ".complete").exists()
    except Exception as e:
        print(f"  ! could not fetch IDMT strings: {e}")
        got["idmt"] = False
    try:
        d = src / "guitarset_hex"
        if not (skip_download and not (d / ".complete").exists()):
            names = [n for n, _, _ in GS_EXCERPTS]
            print("GuitarSet (CC BY 4.0): hexaphonic debleeded, mic and annotations of the selected takes")
            fetch_members(GS_HEX_URL, [f"{n}_hex_cln.wav" for n in names], d / "hex")
            fetch_members(GS_AUDIO_URL, [f"{n}_mic.wav" for n in names], d / "mic")
            fetch_members(GS_ANN_URL, [f"{n}.jams" for n in names], d / "annotation")
            (d / ".complete").write_text(time.strftime("%Y-%m-%d"))
        got["guitarset"] = (d / ".complete").exists()
    except Exception as e:
        print(f"  ! could not fetch GuitarSet hex: {e}")
        got["guitarset"] = False
    return got


# --------------------------------------------------------------------------------------------- tier B


def _riff_b_extra(name: str) -> tuple[list[Note], float, str, str]:
    q = 60 / 120
    e8 = q / 2
    n: list[Note] = []
    t = 0.3
    if name == "stdpower":
        # standard-shape power chords (root on the low string, fifth and octave two frets up on the next two),
        # palm-muted low-string chugs in between: the drop-D case's home ground
        seq = [(0, 3), (2, None), (3, None), (4, 5), (6, None), (7, 6), (8, 5), (10, None), (11, None), (12, 3)]
        for b, f in seq:
            tt = t + b * e8
            if f is None:
                n.append(Note(tt, 0, 0, dur=e8 - 0.02, vel=0.8, mute=True))
            else:
                ln = 2 if b < 12 else 4
                for s, ff in ((0, f), (1, f + 2), (2, f + 2)):
                    n.append(Note(tt + 0.006 * s, s, ff, dur=ln * e8 - 0.02, vel=0.85))
        return n, t + 16 * e8 + 0.8, "od", "standard power chords and low-string chugs, overdrive"
    if name == "arp":
        # open chords picked one string at a time, every note left ringing (strings overlap in pitch and time)
        shapes = [([None, 3, 2, 0, 1, 0], 1), ([None, 0, 2, 2, 1, 0], 1), ([0, 2, 2, 1, 0, 0], 0), ([3, 2, 0, 0, 0, 3], 0)]
        for ci, (shape, root) in enumerate(shapes):
            order = [root, 2, 3, 4, 5, 4, 3, 2]
            for j, s in enumerate(order):
                if shape[s] is None:
                    continue
                n.append(Note(t + (ci * 8 + j) * e8, s, shape[s], dur=None, vel=0.7))
        return n, t + 32 * e8 + 1.0, "clean", "arpeggiated open chords, every string ringing, clean amp"
    raise KeyError(name)


B_PLAN = {  # passage -> cases
    "open": ["dropD", "dadgad", "openG", "mixed", "uniform"],
    "arp": ["dropD", "dadgad", "openG", "uniform"],
    "stdpower": ["dropD", "up"],
    "power": ["dropD", "cstd", "up"],
    "chugs": ["dropD", "cstd"],
    "single": ["dropD", "mixed", "up"],
    "lead": ["dadgad", "mixed"],
}


def _note_ann(notes: list[Note], tuning: list[int], length: float) -> list[dict]:
    return [{
        "onset": nt.t, "offset": nt.t + (nt.dur if nt.dur is not None else length - nt.t),
        "midi": tuning[nt.string] + nt.fret, "string": nt.string, "fret": nt.fret,
        "steady": not (nt.bend or nt.slide or nt.vibrato), "mute": nt.mute,
    } for nt in notes]


def tier_b() -> list[Item]:
    out = []
    for i, (name, cases) in enumerate(B_PLAN.items()):
        notes, length, voice, desc = _riff_b(name) if name in ("open", "power", "chugs", "single", "lead") else _riff_b_extra(name)
        seed = 3000 + i
        for case in cases:
            tun, offs = CASES[case]
            tgt = [o + d for o, d in zip(tun, offs)]
            src = render(notes, tun, length, voice, seed=seed)
            gt = render(notes, tgt, length, voice, seed=seed)
            # render() seeds each note by its index in the whole riff, so a string rendered alone would be a
            # different performance: the stems are rendered note by note with the mix's seeds instead
            stems = _stems_same_seed(notes, tun, length, voice, seed)
            out.append(Item(f"model_{name}", "B", case, f"{desc} ({case})", tun, offs, src, gt,
                            _note_ann(notes, tun, length), stems, mono=name in ("single", "lead"), voice=voice))
    return out


def _stems_same_seed(notes, tun, length, voice, seed) -> np.ndarray:
    from .stringmodel import render_note, VOICES, PRE_DIST_HP
    from .audio import apply_chain

    n_s = int(length * SR)
    ns = sorted(notes, key=lambda n: n.t)
    fixed = []
    for i, n in enumerate(ns):
        nxt = next((m for m in ns[i + 1:] if m.string == n.string), None)
        if nxt is not None:
            gap = nxt.t - n.t
            if n.dur is None or n.dur > gap:
                n = Note(**{**n.__dict__, "dur": max(gap - 0.005, 0.01)})
        fixed.append(n)
    dry = np.zeros((6, n_s))
    for i, n in enumerate(fixed):
        rng = np.random.default_rng([seed, i])
        s, y = render_note(n, tun, SR, rng, n_s)
        dry[n.string, s: s + len(y)] += y
    pre, chain = VOICES[voice]
    out = []
    for s in range(6):
        mix = dry[s]
        if voice in ("dist", "od"):
            x = np.tanh(pre * 0.25 * apply_chain(mix, PRE_DIST_HP, SR))
        elif pre is not None:
            x = np.tanh(pre * 0.25 * mix) / (pre * 0.25)
        else:
            x = mix * 0.25
        out.append(apply_chain(x, chain, SR))
    return np.stack(out).astype(np.float32)


# --------------------------------------------------------------------------------------------- tier I (IDMT)

E8 = 60 / 104 / 2


def _idmt_passages() -> dict[str, list[tuple[float, int, int, float | None, float]]]:
    """passage -> [(time s, string, fret, duration s or None to ring to the end, velocity)]"""
    out = {}
    # barre chords, strummed down (E shape at 5, A shape at 5, E shape at 3, A shape at 7)
    ev = []
    shapes = [([5, 7, 7, 6, 5, 5], 0), ([None, 5, 7, 7, 7, 5], 1), ([3, 5, 5, 4, 3, 3], 0), ([None, 7, 9, 9, 9, 7], 1)]
    for ci, (shape, _) in enumerate(shapes):
        t = LEAD_IN + ci * 4 * E8
        j = 0
        for s in range(6):
            if shape[s] is None:
                continue
            ev.append((t + 0.012 * j, s, shape[s], 4 * E8 - 0.03 if ci < 3 else None, 0.55))
            j += 1
    out["barre"] = ev
    # a low-string riff: power chords on the three low strings, single notes between
    ev = []
    seq = [(0, "p", 3), (2, "n0", 3), (3, "n0", 5), (4, "p", 5), (6, "n1", 3), (7, "n1", 5), (8, "p", 6),
           (10, "n0", 6), (11, "n0", 5), (12, "p", 3)]
    for b, kind, f in seq:
        t = LEAD_IN + b * E8
        last = b == 12
        if kind == "p":
            for s, ff in ((0, f), (1, f + 2), (2, f + 2)):
                ev.append((t + 0.006 * s, s, ff, None if last else 2 * E8 - 0.02, 0.6))
        else:
            ev.append((t, int(kind[1]), f, E8 - 0.02, 0.8))
    out["riff"] = ev
    # arpeggios: E-shape barre at 5 then A-shape at 7, picked low to high and back, everything ringing
    ev = []
    for ci, (shape, root) in enumerate([([5, 7, 7, 6, 5, 5], 0), ([None, 7, 9, 9, 9, 7], 1)]):
        order = [root, 2, 3, 4, 5, 4, 3, 2]
        for j, s in enumerate(order):
            t = LEAD_IN + (ci * 8 + j) * E8
            ev.append((t, s, shape[s], None, 0.7))
    out["arp"] = ev
    return out


I_PLAN = {
    "AR": {"barre": ["dropD", "mixed", "uniform"], "riff": ["dropD", "up"], "arp": ["dadgad", "openG"]},
    "FS": {"barre": ["dadgad", "up"], "riff": ["dropD", "openG"], "arp": ["dropD", "mixed"]},
    "LP": {"barre": ["dropD", "openG"], "riff": ["dropD", "mixed"], "arp": ["dadgad", "up"]},
}


def tier_i(src_root: Path) -> list[Item]:
    root = src_root / "idmt_strings"
    if not (root / ".complete").exists():
        return []
    out = []
    passages = _idmt_passages()
    for g, plan in I_PLAN.items():
        seqs = [IdmtSequence(root, g, s) for s in IDMT_STRINGS]
        for pname, cases in plan.items():
            ev = passages[pname]
            length = max(t for t, *_ in ev) + 1.6
            n = int(length * SR)

            def take(offs):
                stems = np.zeros((6, n), np.float32)
                notes = []
                # a string sounds one note at a time: a note ends where the next on its string starts
                for i, (t, s, f, dur, vel) in enumerate(ev):
                    nxt = min([t2 for t2, s2, *_ in ev[i + 1:] if s2 == s and t2 > t] or [length])
                    d = min(dur if dur is not None else length - t, nxt - t - 0.01)
                    ff = f + offs[s]
                    seg, pitch = seqs[s].note(ff)
                    seg = _norm_note(seg, vel)
                    st = int(round(t * SR)) - int(0.002 * SR)
                    seg = _fade(seg[: int((d + 0.002) * SR)], int(0.015 * SR))
                    e = min(n, st + len(seg))
                    stems[s, st:e] += seg[: e - st]
                    notes.append({"onset": t, "offset": t + d, "midi": pitch, "string": s, "fret": ff, "steady": True})
                return stems, notes

            for case in cases:
                _, offs = CASES[case]
                if any(not (0 <= f + offs[s] <= 20) for _, s, f, *_ in ev):
                    continue
                stems0, notes0 = take([0] * 6)
                stems1, _ = take(offs)
                out.append(Item(f"idmt_{g}_{pname}", "I", case, f"IDMT {g}: {pname}, real notes ({case})", STD, offs,
                                stems0.sum(0), stems1.sum(0), notes0, stems0))
    return out


# --------------------------------------------------------------------------------------------- tiers G and M (GuitarSet)


def tier_gm(src_root: Path) -> list[Item]:
    d = src_root / "guitarset_hex"
    if not (d / ".complete").exists():
        return []
    import soundfile as sf

    from .strings._common import uniform_shift

    out = []
    for name, t0, cases in GS_EXCERPTS:
        hx, sr = sf.read(d / "hex" / f"{name}_hex_cln.wav", dtype="float32", always_2d=True)
        a, b = int(t0 * sr), int((t0 + GS_LEN) * sr)
        from .audio import resample

        stems = np.stack([resample(hx[a:b, c], sr, SR) for c in range(6)])
        mic = load_mono(d / "mic" / f"{name}_mic.wav", start=t0, dur=GS_LEN)
        notes = _gs_notes(d / "annotation" / f"{name}.jams", t0, GS_LEN)
        for nt in notes:
            nt["string"] = int(nt["string"])
            nt["steady"] = True
        pid = "gs_" + re.sub(r"[^A-Za-z0-9]+", "_", name).strip("_").lower()
        for case in cases:
            _, offs = CASES[case]
            ref = sum(uniform_shift(stems[s], SR, offs[s]) for s in range(6))
            out.append(Item(pid, "G", case, f"GuitarSet hex pickup: {name} ({case})", STD, offs, stems.sum(0), ref, notes,
                            stems, gt_kind="hexref"))
            out.append(Item("mic_" + pid[3:], "M", case, f"GuitarSet mic: {name} ({case})", STD, offs, mic, None, notes,
                            None, gt_kind=""))
    return out


# --------------------------------------------------------------------------------------------- tier D and build


def tier_d(items: list[Item]) -> list[Item]:
    out = []
    seeds: dict[str, int] = {}
    for it in items:
        if it.tier not in ("B", "I", "G"):
            continue
        seed = seeds.setdefault(it.pid, 9000 + len(seeds))
        y, g = laptop_mic(it.src, seed)
        gt = laptop_mic(it.gt, seed, gain=g)[0] if it.gt is not None else None
        out.append(Item(f"lap_{it.pid}", "D", it.case, f"laptop-mic copy of {it.pid} ({it.case})", it.open, it.offsets,
                        y, gt, it.notes, None, gt_kind=it.gt_kind, mono=it.mono, voice=it.voice))
    return out


def corpus_dir() -> Path:
    return paths.cache_dir() / "corpus_strings"


def build(force: bool = False, skip_download: bool = False) -> dict:
    cdir = corpus_dir()
    man_path = cdir / "manifest.json"
    if man_path.exists() and not force:
        man = json.loads(man_path.read_text())
        if man.get("version") == VERSION:
            return man
    t0 = time.time()
    fetch(skip_download)
    src_root = paths.sources_dir()
    print("building tier B (string model)")
    its = tier_b()
    print("building tier I (IDMT notes on known strings)")
    its += tier_i(src_root)
    print("building tiers G, M (GuitarSet hex and mic)")
    its += tier_gm(src_root)
    print("building tier D (laptop-mic copies)")
    its += tier_d(its)
    if cdir.exists():
        shutil.rmtree(cdir)
    items = []
    for it in its:
        peak = max([np.max(np.abs(it.src))] + ([np.max(np.abs(it.gt))] if it.gt is not None else []))
        gain = 0.7 / peak if it.tier in ("B", "I", "G") else (0.9 / peak if peak > 0.9 else 1.0)
        d = cdir / it.tier / it.pid / it.case
        write_wav(d / "input.wav", it.src * gain)
        if it.gt is not None:
            write_wav(d / "gt.wav", it.gt * gain)
        if it.stems is not None:
            import soundfile as sf

            sf.write(str(d / "stems.wav"), (it.stems * gain).T.astype(np.float32), SR, subtype="FLOAT")
        (d / "notes.json").write_text(json.dumps(it.notes))
        items.append({
            "id": f"{it.tier}/{it.pid}/{it.case}", "tier": it.tier, "passage": it.pid, "case": it.case, "desc": it.desc,
            "open": [int(o) for o in it.open], "offsets": [int(o) for o in it.offsets],
            "input": f"{it.tier}/{it.pid}/{it.case}/input.wav",
            "gt": f"{it.tier}/{it.pid}/{it.case}/gt.wav" if it.gt is not None else None, "gt_kind": it.gt_kind,
            "stems": f"{it.tier}/{it.pid}/{it.case}/stems.wav" if it.stems is not None else None,
            "notes": f"{it.tier}/{it.pid}/{it.case}/notes.json", "mono": it.mono, "voice": it.voice,
            "n_notes": len(it.notes), "seconds": round(len(it.src) / SR, 2), "local_only": it.tier == "I" or it.pid.startswith("lap_idmt"),
        })
    size = sum(f.stat().st_size for f in cdir.rglob("*") if f.is_file())
    man = {"version": VERSION, "sr": SR, "cases": {k: {"open": v[0], "offsets": v[1]} for k, v in CASES.items()},
           "items": items, "bytes": size, "built_s": round(time.time() - t0, 1)}
    man_path.write_text(json.dumps(man, indent=1))
    print(f"strings corpus: {len(items)} items, {size / 1e6:.1f} MB, {time.time() - t0:.0f} s -> {cdir}")
    return man


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--offline", action="store_true")
    a = ap.parse_args()
    man = build(force=a.force, skip_download=a.offline)
    from collections import Counter

    print("items per tier:", dict(sorted(Counter(i["tier"] for i in man["items"]).items())))
    print("items per case:", dict(sorted(Counter(i["case"] for i in man["items"]).items())))


if __name__ == "__main__":
    main()
