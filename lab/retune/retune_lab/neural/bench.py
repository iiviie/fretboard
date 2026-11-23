"""Interim benchmark of the neural methods against librosa_pv, until `python -m retune_lab.run` lands.

    uv run --group neural python -m retune_lab.neural.bench render [--tiers A B C D]   # GPU, one process
    uv run --group neural python -m retune_lab.neural.bench score [--jobs 4]           # CPU, metrics
    uv run python -m retune_lab.neural.bench table                                     # print the tables
    uv run --group neural python -m retune_lab.neural.bench prerender --methods bigvgan_mel,...   # for run.py

prerender fills the runner's own output cache (<cache>/out/<method>/, same cache key, round trips included)
from one GPU process, so `python -m retune_lab.run --methods ...` can then score the neural methods with
several CPU workers without each of them loading a model (run it with CUDA_VISIBLE_DEVICES= to be sure).

render writes <cache>/out_neural/<variant>/<item id>.wav plus timings; score runs retune_lab.metrics.score
on each (ground truth where the item has it); table aggregates per tier and k.

Variants: the methods with their params, plus `gt_<vocoder>` (the ground truth through that vocoder: the best a
method built on it could score, i.e. its ceiling).
"""

from __future__ import annotations

import argparse
import json
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from .. import metrics as M
from .. import paths
from ..audio import SR, load_mono, write_wav
from ..methods import discover

VARIANTS = {
    "librosa_pv": ("librosa_pv", {}),
    "rb_r3_formant": ("rb_r3_formant", {}),
    "bigvgan_hybrid_pv": ("bigvgan_hybrid", {"base": "librosa_pv"}),
    "discoder_hybrid_pv": ("discoder_hybrid", {"base": "librosa_pv"}),
    "bigvgan_mel": ("bigvgan_mel", {"domain": "mel"}),
    "bigvgan_mel_lin": ("bigvgan_mel", {"domain": "lin"}),
    "bigvgan_mel_lin_tonal": ("bigvgan_mel", {"domain": "lin", "tonal_gain": True}),
    "bigvgan_hybrid": ("bigvgan_hybrid", {}),
    "discoder_mel": ("discoder_mel", {"domain": "mel"}),
    "discoder_hybrid": ("discoder_hybrid", {}),
    "bigvgan_varispeed": ("bigvgan_mel", {"domain": "varispeed"}),
    "bigvgan_varispeed_env": ("bigvgan_mel", {"domain": "varispeed", "envelope": True}),
    "discoder_varispeed": ("discoder_mel", {"domain": "varispeed"}),
    "discoder_varispeed_env": ("discoder_mel", {"domain": "varispeed", "envelope": True}),
}
GT_VOCODED = {"gt_bigvgan": "bigvgan", "gt_discoder": "discoder"}  # the ground truth through each vocoder


def out_root() -> Path:
    return paths.cache_dir() / "out_neural"


def manifest_items(tiers: list[str]) -> list[dict]:
    man = json.loads((paths.corpus_dir() / "manifest.json").read_text())
    return [i for i in man["items"] if i["tier"] in tiers]


def render(tiers: list[str], variants: list[str]) -> None:
    import importlib

    mods = discover()
    cd = paths.corpus_dir()
    timing = {}
    tpath = out_root() / "timing.json"
    if tpath.exists():
        timing = json.loads(tpath.read_text())
    warmed: set[str] = set()
    for it in manifest_items(tiers):
        x = load_mono(cd / it["input"])
        for v in variants:
            if v in GT_VOCODED:
                if not it["gt"]:
                    continue
                voc = importlib.import_module(f"{__package__}.{GT_VOCODED[v]}").get()
                voc.model  # load outside the timing
                y_in = load_mono(cd / it["gt"])
                fn = lambda: voc.resynth(y_in)  # noqa: E731
            else:
                name, params = VARIANTS[v]
                fn = lambda: mods[name].shift(x, SR, -it["k"], **params)  # noqa: E731
            if v not in GT_VOCODED and v not in warmed:
                mods[VARIANTS[v][0]].shift(x[: SR], SR, -it["k"], **VARIANTS[v][1])  # model load + CUDA warm-up
                warmed.add(v)
            t0 = time.perf_counter()
            y = fn()
            dt = time.perf_counter() - t0
            assert len(y) == len(x) and y.dtype == np.float32, (v, it["id"], len(y), len(x))
            write_wav(out_root() / v / f"{it['id']}.wav", y)
            timing.setdefault(v, {})[it["id"]] = {"s": dt, "audio_s": len(x) / SR, "peak": float(np.abs(y).max())}
        print(it["id"], flush=True)
    tpath.write_text(json.dumps(timing, indent=1))


def prerender(methods: list[str], tiers: list[str]) -> None:
    from .. import run
    from ..corpus import CORPUS_VERSION

    mods = discover()
    cd = paths.corpus_dir()
    items = manifest_items(tiers)
    for m in methods:
        mod = mods[m]
        key = f"{run.method_key(mod)}-c{CORPUS_VERSION}"
        mod.shift(load_mono(cd / items[0]["input"])[:SR], SR, -2.0)  # model load + CUDA warm-up, outside the timing
        for it in items:
            x = load_mono(cd / it["input"])
            y, _ = run._produce(m, mod, x, -float(it["k"]), run._item_out(m, it), key)
            if it["gt"] is None:
                from ..audio import fit_length

                run._produce(m, mod, fit_length(y, len(x)), float(it["k"]), run._item_out(m, it, ".rt"), key)
        print(m, "done", flush=True)


def _score_one(args):
    it, variants = args
    cd = paths.corpus_dir()
    x = load_mono(cd / it["input"])
    gt = load_mono(cd / it["gt"]) if it["gt"] else None
    notes = json.loads((cd / it["notes"]).read_text())
    ref = M.reference_analysis(x, gt, notes, it["mono"])
    rows = []
    for v in variants:
        p = out_root() / v / f"{it['id']}.wav"
        if not p.exists():
            continue
        y = load_mono(p)
        m = M.score(y, x, gt, it["k"], notes, it["mono"], ref)
        rows.append({"variant": v, "item": it["id"], "tier": it["tier"], "k": it["k"], **{k: (None if isinstance(val, float) and not np.isfinite(val) else val) for k, val in m.items()}})
    return rows


def score(tiers: list[str], variants: list[str], jobs: int) -> None:
    items = manifest_items(tiers)
    spath = out_root() / "scores.json"
    ids = {it["id"] for it in items}
    # keep earlier scores of other variants/items; replace the ones being rescored
    out = [r for r in json.loads(spath.read_text()) if not (r["variant"] in variants and r["item"] in ids)] if spath.exists() else []
    with ProcessPoolExecutor(jobs) as ex:
        for rows in ex.map(_score_one, [(it, variants) for it in items]):
            out += rows
            if rows:
                print(rows[0]["item"], flush=True)
    spath.write_text(json.dumps(out, indent=1))


COLS = [("mrstft_db", "MR-STFT dB"), ("logmel_db", "log-mel dB"), ("envelope_db", "env dB"), ("visqol", "ViSQOL"),
        ("pitch_gt_cents", "pitch vs gt c"), ("note_cents", "note c"), ("onset_corr", "onset r"), ("preecho_db", "pre-echo dB"),
        ("lufs_delta", "LUFS d"), ("shift_err_cents", "shift err c"), ("onset_ms", "onset ms")]


def table() -> None:
    rows = json.loads((out_root() / "scores.json").read_text())
    variants = list(dict.fromkeys(r["variant"] for r in rows))
    for tier in sorted({r["tier"] for r in rows}):
        for k in (2, 4):
            sel = [r for r in rows if r["tier"] == tier and r["k"] == k]
            if not sel:
                continue
            cols = [c for c in COLS if any(r.get(c[0]) is not None for r in sel)]
            n = len({r["item"] for r in sel})
            print(f"\n### Tier {tier}, k={k} ({n} items, median over items)\n")
            print("| variant | " + " | ".join(h for _, h in cols) + " |")
            print("|---|" + "---|" * len(cols))
            for v in variants:
                vs = [r for r in sel if r["variant"] == v]
                if not vs:
                    continue
                cells = []
                for c, _ in cols:
                    vals = [r[c] for r in vs if r.get(c) is not None]
                    if c in ("pitch_gt_cents", "shift_err_cents", "lufs_delta"):
                        vals = [abs(a) for a in vals]
                    cells.append(f"{np.median(vals):.2f}" if vals else "")
                print(f"| {v} | " + " | ".join(cells) + " |")
    t = json.loads((out_root() / "timing.json").read_text())
    print("\n### Runtime (seconds per second of audio, median)\n")
    for v, d in t.items():
        print(f"- {v}: {np.median([e['s'] / e['audio_s'] for e in d.values()]):.4f}, max peak {max(e['peak'] for e in d.values()):.3f}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["render", "score", "table", "prerender"])
    ap.add_argument("--methods", default="bigvgan_mel,discoder_mel,bigvgan_hybrid,discoder_hybrid,bigvgan_identity,discoder_identity")
    ap.add_argument("--tiers", nargs="*", default=["A", "B", "C", "D"])
    ap.add_argument("--variants", nargs="*", default=list(VARIANTS) + list(GT_VOCODED))
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()
    if a.cmd == "render":
        render(a.tiers, a.variants)
    elif a.cmd == "prerender":
        prerender(a.methods.split(","), a.tiers)
    elif a.cmd == "score":
        score(a.tiers, a.variants, a.jobs)
    else:
        table()


if __name__ == "__main__":
    main()
