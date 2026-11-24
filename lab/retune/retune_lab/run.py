"""Run every pitch-shift method over the corpus, score it, write the leaderboard.

    uv run python -m retune_lab.run [--methods a,b] [--tiers A,B,C,D] [--k 2,4] [--jobs 4] [--no-visqol]
    uv run python -m retune_lab.run --report-only      # rebuild leaderboard/report from results.json + ratings
    uv run python -m retune_lab.run --strings [--cases dropD,...] [--methods ...]   # per-string corpus -> results/strings-*

Outputs are cached in .cache/retune/out/<method>/ (recomputed when the method's VERSION/PARAMS or the corpus
change). Writes lab/retune/results/{leaderboard.md,results.json}, the HTML report in .cache/retune/report/ and
the blind listening page in .cache/retune/listen/.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import pickle
import sys
import time
import traceback
import warnings
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np

from . import paths
from .audio import SR, fit_length, load_mono, write_wav

GT = "ground_truth"
warnings.filterwarnings("ignore", category=FutureWarning)  # librosa 1.0 deprecation chatter, in every worker


# --------------------------------------------------------------------------------------------- methods


def methods_available() -> dict:
    from .methods import discover

    return discover()


def method_kind(name: str, mod=None) -> str:
    if name == GT:
        return "ceiling"
    return "control" if getattr(mod, "CONTROL", False) else "candidate"


def method_key(mod) -> str:
    """Changes whenever the method's declared version or default params change: invalidates cached outputs."""
    blob = json.dumps({"v": getattr(mod, "VERSION", "1"), "p": getattr(mod, "PARAMS", {})}, sort_keys=True, default=str)
    return hashlib.sha1(blob.encode()).hexdigest()[:12]


# --------------------------------------------------------------------------------------------- per-item work


def _cdir(item: dict) -> Path:
    """The corpus an item lives in: the main one, or the upward-shift side corpus (corpus.build_up)."""
    return paths.cache_dir() / item.get("corpus", "corpus")


def _item_out(method: str, item: dict, suffix: str = "") -> Path:
    return paths.out_dir() / method / f"{item['id']}{suffix}.wav"


def _ref_path(item: dict) -> Path:
    return paths.out_dir() / "_ref" / f"{item['id']}.pkl"


def _load_notes(item: dict) -> list[dict]:
    p = _cdir(item) / item["notes"]
    return json.loads(p.read_text()) if p.exists() else []


REF_VERSION = 2  # bump when reference_analysis changes


def reference_task(item: dict, corpus_version: int) -> str:
    from .metrics import reference_analysis

    p = _ref_path(item)
    if p.exists():
        try:
            d = pickle.loads(p.read_bytes())
            if d.get("_corpus") == corpus_version and d.get("_v") == REF_VERSION:
                return item["id"]
        except Exception:
            pass
    cd = _cdir(item)
    x = load_mono(cd / item["input"])
    gt = load_mono(cd / item["gt"]) if item["gt"] else None
    ref = reference_analysis(x, gt, _load_notes(item), item["mono"])
    ref["_corpus"] = corpus_version
    ref["_v"] = REF_VERSION
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(pickle.dumps(ref))
    return item["id"]


def _produce(method: str, mod, x: np.ndarray, semis: float, out: Path, key: str) -> tuple[np.ndarray, dict]:
    meta_p = out.with_suffix(".json")
    if out.exists() and meta_p.exists():
        meta = json.loads(meta_p.read_text())
        if meta.get("key") == key and meta.get("n_in") == len(x):
            return load_mono(out), meta
    t = time.perf_counter()
    y = mod.shift(x.copy(), SR, semis)
    secs = time.perf_counter() - t
    y = np.asarray(y, dtype=np.float32).reshape(-1)
    meta = {"key": key, "n_in": len(x), "n_out": len(y), "secs": secs, "finite": bool(np.all(np.isfinite(y)))}
    y = np.nan_to_num(y)
    write_wav(out, y)
    meta_p.write_text(json.dumps(meta))
    return y, meta


def eval_task(method: str, item: dict, with_visqol: bool, corpus_version: int, force: bool) -> dict:
    """Produce (or reuse) one method's output for one item and score it."""
    from . import metrics as M

    rec = {"method": method, "item": item["id"], "tier": item["tier"], "k": item["k"], "passage": item["passage"], "has_gt": item["gt"] is not None}
    try:
        cd = _cdir(item)
        x = load_mono(cd / item["input"])
        gt = load_mono(cd / item["gt"]) if item["gt"] else None
        ref = pickle.loads(_ref_path(item).read_bytes())
        notes = _load_notes(item)
        k = item["k"]
        if method == GT:
            if gt is None:
                return {**rec, "skipped": "no ground truth"}
            y, meta = gt, {"n_in": len(x), "n_out": len(gt), "secs": 0.0, "finite": True}
        else:
            mod = methods_available()[method]
            key = f"{method_key(mod)}-c{corpus_version}"
            out = _item_out(method, item)
            if force:
                for p in (out, out.with_suffix(".json")):
                    p.unlink(missing_ok=True)
            y, meta = _produce(method, mod, x, -float(k), out, key)
        rec["len_ok"] = meta["n_out"] == meta["n_in"]
        rec["len_ratio"] = meta["n_out"] / meta["n_in"]
        rec["finite"] = meta["finite"]
        rec["rtf"] = meta["secs"] / (len(x) / SR)
        rec["secs"] = meta["secs"]
        yf = fit_length(y, len(x))  # a wrong-length output is scored as it would play against the original
        rec.update(M.score(yf, x, gt, k, notes, item["mono"], ref, with_visqol=with_visqol))
        if gt is None and method != GT:
            # round trip: -k then +k, against the input (reported only; identity would ace it)
            out_rt = _item_out(method, item, ".rt")
            rt, _ = _produce(method, mod, yf, float(k), out_rt, key)
            rec.update(M.roundtrip(fit_length(rt, len(x)), x))
    except Exception as e:
        rec["error"] = f"{type(e).__name__}: {e}"
        rec["traceback"] = traceback.format_exc(limit=6)
    return rec


# --------------------------------------------------------------------------------------------- aggregation

# Fixed scales: one unit of penalty is a clearly audible difference. These are set from listening experience,
# not fitted to any method's results, so adding methods never changes another method's score.
SCALES = {
    "pitch": 20.0,  # cents: global pitch offset vs ground truth (or vs the requested shift without it)
    "note": 20.0,  # cents: median per-note error (monophonic items)
    "logmel": 3.0,  # dB: mean log-mel difference vs ground truth
    "envelope": 3.0,  # dB: spectral envelope (body/formants) difference vs ground truth
    "onset_ms": 10.0,  # ms: onset displacement
    "onset_corr": 0.2,  # 1 - onset envelope correlation
    "preecho": 6.0,  # dB of pre-echo beyond the reference's
    "lufs": 2.0,  # LU loudness change beyond the reference's
    "strings": 0.1,  # per-string items: 1 - string_ok (share of notes off their own string's target pitch)
}
CAP = 10.0  # no single component counts more than this many units
LENGTH_PENALTY = 10.0


def _f(v) -> float | None:
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if np.isfinite(v) else None


def penalty(r: dict) -> tuple[float, dict]:
    """Penalty of one scored item (lower is better) and its components."""
    c = {}
    pg = _f(r.get("pitch_gt_cents"))
    c["pitch"] = abs(pg if pg is not None else (_f(r.get("shift_err_cents")) or 0.0)) / SCALES["pitch"]
    if _f(r.get("note_cents")) is not None:
        c["note"] = _f(r["note_cents"]) / SCALES["note"] + 5 * (_f(r.get("note_missing")) or 0)
    if _f(r.get("logmel_db")) is not None:
        c["logmel"] = _f(r["logmel_db"]) / SCALES["logmel"]
    if _f(r.get("envelope_db")) is not None:
        c["envelope"] = _f(r["envelope_db"]) / SCALES["envelope"]
    om = _f(r.get("onset_ms"))
    c["onset"] = (om if om is not None else 50.0) / SCALES["onset_ms"] + 10 * (_f(r.get("onset_miss")) or 0)
    oc = _f(r.get("onset_corr"))
    c["onset_corr"] = (1 - (oc if oc is not None else 0)) / SCALES["onset_corr"]
    c["preecho"] = max(0.0, _f(r.get("preecho_db")) or 0.0) / SCALES["preecho"]
    c["lufs"] = abs(_f(r.get("lufs_delta")) or 0.0) / SCALES["lufs"]
    if _f(r.get("string_ok")) is not None:  # per-string items: notes landing where their own string puts them
        c["strings"] = (1 - _f(r["string_ok"])) / SCALES["strings"]
    c = {k: min(v, CAP) for k, v in c.items()}
    total = sum(c.values()) + (0.0 if r.get("len_ok", True) else LENGTH_PENALTY)
    return total, c


LEAD_METRICS = [
    ("penalty", "penalty ↓", "{:.2f}"),
    ("string_ok", "string ok ↑", "{:.2f}"),
    ("string_land_moved", "moved notes ok", "{:.0%}"),
    ("string_land_still", "still notes ok", "{:.0%}"),
    ("pitch_gt_cents", "pitch vs GT ¢", "{:+.0f}"),
    ("shift_err_cents", "shift err ¢", "{:+.0f}"),
    ("note_cents", "note ¢", "{:.0f}"),
    ("logmel_db", "log-mel dB", "{:.2f}"),
    ("mrstft_db", "MR-STFT dB", "{:.2f}"),
    ("envelope_db", "envelope dB", "{:.2f}"),
    ("onset_corr", "onset corr", "{:.3f}"),
    ("onset_ms", "onset ms", "{:.1f}"),
    ("preecho_db", "pre-echo dB", "{:+.1f}"),
    ("lufs_delta", "LUFS Δ", "{:+.1f}"),
    ("visqol", "ViSQOL", "{:.2f}"),
    ("roundtrip_logmel_db", "round-trip dB*", "{:.2f}"),
    ("rtf", "RTF", "{:.3f}"),
]


def aggregate(records: list[dict], methods_meta: dict) -> dict:
    ok = [r for r in records if "error" not in r and "skipped" not in r]
    for r in ok:
        r["penalty"], r["components"] = penalty(r)
    groups: dict = {}

    def add(key, r):
        groups.setdefault(key, []).append(r)

    for r in ok:
        has_gt = r.get("has_gt", r["tier"] in ("A", "B"))
        for k in (r["k"], "all"):
            add((r["method"], k, "all"), r)
            add((r["method"], k, r["tier"]), r)
            add((r["method"], k, "gt" if has_gt else "nogt"), r)
    agg = {}
    metric_keys = sorted({m for r in ok for m, v in r.items() if isinstance(v, (int, float)) and not isinstance(v, bool)} - {"k"})
    for (m, k, scope), rs in groups.items():
        d = {"n": len(rs)}
        for mk in metric_keys:
            vals = [_f(r.get(mk)) for r in rs]
            vals = [v for v in vals if v is not None]
            if vals:
                d[mk] = float(np.mean(vals))
        d["len_ok"] = all(r.get("len_ok", True) for r in rs)
        comp = {}
        for r in rs:
            for ck, cv in r["components"].items():
                comp.setdefault(ck, []).append(cv)
        d["components"] = {ck: float(np.mean(v)) for ck, v in comp.items()}
        agg.setdefault(m, {}).setdefault(str(k), {})[scope] = d
    return agg


def control_checks(agg: dict) -> list[dict]:
    """The metric set must rank: ground truth > a plausible shift > wrong-amount shifts and identity."""
    checks = []

    def get(m, k, scope, key="penalty"):
        return agg.get(m, {}).get(str(k), {}).get(scope, {}).get(key)

    def check(name, cond, detail):
        checks.append({"check": name, "pass": bool(cond), "detail": detail})

    base = "librosa_pv"
    bad = ["identity", "wrong_less", "wrong_more", "resample"]
    for k in sorted({k for m in agg for k in agg[m] if k != "all"}, key=int):
        g, b = get(GT, k, "gt"), get(base, k, "gt")
        if g is not None and b is not None:
            check(f"k={k}: ground truth beats {base} (GT tiers)", g < b, f"{g:.2f} < {b:.2f}")
        for scope, label in (("gt", "GT tiers"), ("nogt", "no-GT tier"), ("all", "all tiers")):
            b = get(base, k, scope)
            for m in bad:
                v = get(m, k, scope)
                if b is not None and v is not None:
                    check(f"k={k}: {base} beats {m} ({label})", b < v, f"{b:.2f} < {v:.2f}")
        # the metrics that should single out each control
        for m, key, want in (
            ("wrong_less", "pitch_gt_cents", "≈ +100"), ("wrong_more", "pitch_gt_cents", "≈ -100"),
            ("identity", "pitch_gt_cents", f"≈ +{100 * int(k)}"),
        ):
            v = get(m, k, "gt", key)
            if v is not None:
                target = {"wrong_less": 100, "wrong_more": -100, "identity": 100 * int(k)}[m]
                check(f"k={k}: {m} pitch vs GT reads {want}", abs(v - target) < 25, f"{v:+.0f} ¢")
        v = get("resample", k, "all", "len_ok")
        if v is not None:
            check(f"k={k}: resample's wrong length is flagged", v is False, "length contract broken" if v is False else "not flagged")
        v, b = get("resample", k, "all", "onset_corr"), get(base, k, "all", "onset_corr")
        vm, bm = get("resample", k, "all", "onset_miss"), get(base, k, "all", "onset_miss")
        if None not in (v, b, vm, bm):
            check(f"k={k}: resample's late notes are seen (onset envelope and onsets missed)", v < b - 0.3 and vm > bm + 0.2,
                  f"corr {v:.2f} vs {b:.2f}, missed {vm:.0%} vs {bm:.0%}")
    return checks


# --------------------------------------------------------------------------------------------- uncertainty

BOOT_SCOPES = [("all", "all items"), ("gt", "with GT"), ("nogt", "no GT"), ("A", "A"), ("B", "B"), ("C", "C"), ("D", "D")]


def cluster_of(item_id: str) -> str:
    """Items that are not independent share a cluster: a passage at k=2 and k=4 and its laptop-mic copy."""
    p = item_id.split("/")[1]
    return p[4:] if p.startswith("lap_") else p


def _in_scope(r: dict, scope: str) -> bool:
    if scope == "all":
        return True
    if scope == "gt":
        return bool(r.get("has_gt"))
    if scope == "nogt":
        return not r.get("has_gt")
    return r["tier"] == scope


def bootstrap(records: list[dict], kinds: dict, top: int = 8, n_boot: int = 4000, seed: int = 0, scopes=None) -> dict:
    """95% cluster-bootstrap CIs of the mean penalty (k = all) for the best `top` candidates in each scope, and
    a paired test against that scope's best: resampling whole passages (with their k=2/k=4 items and laptop
    copies) together, the same draw for every method, so shared item difficulty cancels in the differences."""
    ok = [r for r in records if "penalty" in r]
    cands = sorted({r["method"] for r in ok if kinds.get(r["method"]) == "candidate"})
    pen = {(r["method"], r["item"]): r["penalty"] for r in ok}
    out = {}
    rng = np.random.default_rng(seed)
    for scope, _ in scopes or BOOT_SCOPES:
        items = sorted({r["item"] for r in ok if _in_scope(r, scope)})
        # only methods scored on every item of the scope (a method with failed items is listed in Errors instead)
        mc = [m for m in cands if all((m, i) in pen for i in items)]
        if not items or not mc:
            continue
        P = np.array([[pen[(m, i)] for m in mc] for i in items])  # items x methods
        point = P.mean(axis=0)
        order = np.argsort(point)[:top]
        cl = sorted({cluster_of(i) for i in items})
        ci_idx = {c: j for j, c in enumerate(cl)}
        C = np.zeros((len(cl), len(items)))
        for j, i in enumerate(items):
            C[ci_idx[cluster_of(i)], j] = 1
        S, cnt = C @ P, C.sum(axis=1)  # per-cluster sums and item counts
        W = np.stack([np.bincount(rng.integers(0, len(cl), len(cl)), minlength=len(cl)) for _ in range(n_boot)])
        means = (W @ S) / (W @ cnt)[:, None]  # n_boot x methods
        best = int(order[0])
        rows = []
        for j in order:
            lo, hi = np.percentile(means[:, j], [2.5, 97.5])
            d = means[:, j] - means[:, best]
            dlo, dhi = np.percentile(d, [2.5, 97.5])
            rows.append({
                "method": mc[j], "penalty": float(point[j]), "ci": [float(lo), float(hi)],
                "diff_vs_best": float(point[j] - point[best]), "diff_ci": [float(dlo), float(dhi)],
                "p_better_than_best": float(np.mean(d < 0)),
                "tied_with_best": bool(j == best or dlo <= 0),
            })
        out[scope] = {"n_items": len(items), "n_clusters": len(cl), "rows": rows}
    return out


def bootstrap_md(boot: dict, scopes_all=None, unit: str | None = None) -> list[str]:
    if not boot:
        return []
    lines = ["", "## Uncertainty: 95% cluster-bootstrap intervals" + (" (k = 2 and 4 pooled)" if unit is None else ""), ""]
    lines.append(
        (unit or "Resampling unit: a passage, with its k=2 and k=4 items and its laptop-mic copy (they are not independent). ") +
        "The same draws are used for every method, so differences are paired. A method is *tied with the best* when "
        "the 95% interval of its paired difference to the best reaches 0; ‡ marks it. Candidates only (no controls); "
        "– means not among that column's best eight."
    )
    names = []
    for sc in boot.values():
        names += [r["method"] for r in sc["rows"] if r["method"] not in names]
    rank_all = {r["method"]: r["penalty"] for r in boot.get("all", {}).get("rows", [])}
    names.sort(key=lambda m: rank_all.get(m, 1e9))
    scopes = [(s, t) for s, t in (scopes_all or BOOT_SCOPES) if s in boot]
    lines.append("")
    lines.append("| method | " + " | ".join(f"{t} (n={boot[s]['n_items']}, {boot[s]['n_clusters']} passages)" for s, t in scopes) + " |")
    lines.append("|---|" + "---|" * len(scopes))
    for m in names:
        cells = []
        for s, _ in scopes:
            r = next((r for r in boot[s]["rows"] if r["method"] == m), None)
            if r is None:
                cells.append("–")
                continue
            best = boot[s]["rows"][0]["method"] == m
            mark = "**best**" if best else ("‡" if r["tied_with_best"] else "")
            cells.append(f"{r['penalty']:.2f} [{r['ci'][0]:.2f}, {r['ci'][1]:.2f}] {mark}".strip())
        lines.append(f"| `{m}` | " + " | ".join(cells) + " |")
    lines.append("")
    for s, t in scopes:
        rows = boot[s]["rows"]
        tied = [r for r in rows[1:] if r["tied_with_best"]]
        apart = [r for r in rows[1:] if not r["tied_with_best"]]
        txt = f"- **{t}**: best `{rows[0]['method']}`"
        if tied:
            txt += "; statistically tied: " + ", ".join(f"`{r['method']}` (+{r['diff_vs_best']:.2f}, Δ CI [{r['diff_ci'][0]:+.2f}, {r['diff_ci'][1]:+.2f}])" for r in tied)
        if apart:
            txt += "; really worse: " + ", ".join(f"`{r['method']}` (+{r['diff_vs_best']:.2f})" for r in apart)
        lines.append(txt)
    return lines


def compute_md(records: list[dict], kinds: dict) -> list[str]:
    tot: dict = {}
    for r in records:
        if r.get("secs") is not None and r["method"] != GT:
            t = tot.setdefault(r["method"], [0.0, 0.0, 0])
            t[0] += r["secs"]
            t[1] = max(t[1], r.get("rtf") or 0)
            t[2] += 1
    if not tot:
        return []
    lines = ["", "## Compute (forward shift only; as measured when each output was produced)", ""]
    lines.append("| method | kind | total s | items | mean RTF | worst RTF |")
    lines.append("|---|---|---|---|---|---|")
    rtf = {}
    for r in records:
        if r.get("rtf") is not None:
            rtf.setdefault(r["method"], []).append(r["rtf"])
    for m, (s_, worst, n) in sorted(tot.items(), key=lambda kv: kv[1][0]):
        lines.append(f"| `{m}` | {kinds.get(m, '?')} | {s_:.1f} | {n} | {np.mean(rtf.get(m, [0])):.3f} | {worst:.3f} |")
    return lines


def _fmt(v, f):
    return "–" if v is None else f.format(v)


def leaderboard_md(agg: dict, checks: list[dict], meta: dict, ratings: dict | None) -> str:
    if meta.get("intro"):  # another corpus (per-string) brings its own title and explanation
        lines = list(meta["intro"])
    else:
        lines = ["# Retune leaderboard", ""]
        lines.append(
            f"Corpus v{meta['corpus_version']}: {meta['n_items']} items ({meta['tiers']}), k = {meta['ks']}. "
            f"Generated {meta['when']} by `python -m retune_lab.run`. Lower penalty is better; ground truth is the ceiling."
        )
        lines.append("")
    lines.append(
        "Penalty = mean over items of fixed-scale components (pitch 20 ¢, per-note pitch 20 ¢, log-mel 3 dB, envelope "
        "3 dB, onset 10 ms + misses, 1 − onset corr per 0.2, pre-echo 6 dB, loudness 2 LU, each capped at 10; +10 for an "
        "output of the wrong length). \\* round-trip (−k then +k vs the input, no-GT items) is reported, never ranked: "
        "identity round-trips perfectly."
    )
    order_keys = sorted({k for m in agg for k in agg[m]}, key=lambda s: (s == "all", s))
    titles = meta.get("titles") or (("gt", "items with ground truth (A, B and their laptop-mic copies)"), ("nogt", "real recordings without ground truth (C and its laptop-mic copies)"))
    for k in order_keys:
        for scope, title in titles:
            rows = [(m, agg[m][k][scope]) for m in agg if k in agg[m] and scope in agg[m][k]]
            if not rows:
                continue
            rows.sort(key=lambda r: r[1].get("penalty", 1e9))
            lines += ["", f"## k = {k}: {title}", ""]
            cols = [c for c in LEAD_METRICS if any(c[0] in d for _, d in rows)]
            hdr = ["#", "method", "kind"] + [c[1] for c in cols] + ["len", "n"]
            if ratings:
                hdr.insert(4, "ears (1-5)")
            lines.append("| " + " | ".join(hdr) + " |")
            lines.append("|" + "---|" * len(hdr))
            for i, (m, d) in enumerate(rows, 1):
                cells = [str(i), f"`{m}`", meta["kinds"].get(m, "?")] + [_fmt(d.get(c[0]), c[2]) for c in cols]
                cells += ["ok" if d.get("len_ok", True) else "**wrong**", str(d["n"])]
                if ratings:
                    rr = ratings.get(m)
                    cells.insert(4, f"{rr['mean']:.2f} ({rr['n']})" if rr else "–")
                lines.append("| " + " | ".join(cells) + " |")
    # per tier
    lines += ["", "## Penalty by tier (k = all)", ""]
    tiers = sorted({t for m in agg for t in agg[m].get("all", {}) if len(t) == 1})
    lines.append("| method | " + " | ".join(tiers) + " |")
    lines.append("|---|" + "---|" * len(tiers))
    for m in sorted(agg, key=lambda m: agg[m].get("all", {}).get("all", {}).get("penalty", 1e9)):
        lines.append(f"| `{m}` | " + " | ".join(_fmt(agg[m].get("all", {}).get(t, {}).get("penalty"), "{:.2f}") for t in tiers) + " |")
    lines += bootstrap_md(meta.get("_boot", {}), meta.get("_boot_scopes"), meta.get("_boot_unit"))
    lines += compute_md(meta.get("_records", []), meta["kinds"])
    lines += ["", "## Negative controls", ""]
    npass = sum(c["pass"] for c in checks)
    lines.append(f"{npass}/{len(checks)} checks pass.")
    lines.append("")
    for c in checks:
        lines.append(f"- {'PASS' if c['pass'] else '**FAIL**'}: {c['check']} ({c['detail']})")
    if meta.get("errors"):
        lines += ["", "## Errors", ""]
        for e in meta["errors"][:30]:
            lines.append(f"- `{e['method']}` on `{e['item']}`: {e['error']}")
    return "\n".join(lines) + "\n"


def _round(o, nd: int = 4):
    if isinstance(o, float):
        return round(o, nd) if np.isfinite(o) else None
    if isinstance(o, dict):
        return {k: _round(v, nd) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_round(v, nd) for v in o]
    return o


def load_ratings() -> dict | None:
    """Blind listening ratings folded per method: {method: {mean, n}}."""
    d = paths.listen_dir()
    rp, kp = d / "ratings.json", d / "key.json"
    if not (rp.exists() and kp.exists()):
        return None
    key = json.loads(kp.read_text())["clips"]
    per: dict = {}
    for r in json.loads(rp.read_text()).get("ratings", []):
        m = key.get(r.get("clip"), {}).get("method")
        if m and isinstance(r.get("rating"), (int, float)):
            per.setdefault(m, []).append(float(r["rating"]))
    return {m: {"mean": float(np.mean(v)), "n": len(v)} for m, v in per.items()} or None


def write_outputs(records: list[dict], meta: dict, prefix: str = "", checks_fn=None, boot_scopes=None,
                  boot_unit: str | None = None) -> dict:
    """prefix "" writes results.json / leaderboard.md; "strings-" the per-string corpus's."""
    agg = aggregate(records, meta)
    checks = (checks_fn or control_checks)(agg)
    ratings = load_ratings() if not prefix else None
    boot = bootstrap(records, meta["kinds"], scopes=boot_scopes)
    paths.RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    slim = [{k: v for k, v in r.items() if k != "traceback"} for r in records]
    # per-item rows for local-only material (the owner's song stems) stay in the cache, never committed
    local = [r for r in slim if "/stem_" in r["item"]]
    shared = [r for r in slim if "/stem_" not in r["item"]]
    (paths.out_dir() / f"{prefix}results.local.json").write_text(json.dumps({"items": local}, default=float))
    doc = {"meta": meta, "aggregate": _round(agg), "bootstrap": _round(boot), "checks": checks, "ratings": ratings,
           "note": "per-item rows for local-only stems are in .cache/retune/out/results.local.json"}
    body = json.dumps(doc, indent=1, default=float)[:-2]
    # one item per line (small, diffable); components are recomputed from the metrics by aggregate()
    rows = ",\n".join("  " + json.dumps(_round({k: v for k, v in r.items() if k != "components"}), default=float) for r in shared)  # one item per line: small, diffable
    (paths.RESULTS_DIR / f"{prefix}results.json").write_text(body + ',\n "items": [\n' + rows + "\n ]\n}\n")
    md = leaderboard_md(agg, checks, {**meta, "_boot": boot, "_records": records, "_boot_scopes": boot_scopes,
                                      "_boot_unit": boot_unit}, ratings)
    (paths.RESULTS_DIR / f"{prefix}leaderboard.md").write_text(md)
    return {"agg": agg, "checks": checks, "md": md, "boot": boot}


def up_control_checks(agg: dict) -> list[dict]:
    """Shifting up: ground truth beats every candidate, every candidate beats no shift (identity)."""
    checks = []

    def get(m, k, key="penalty"):
        return agg.get(m, {}).get(str(k), {}).get("gt", {}).get(key)

    for k in sorted({k for m in agg for k in agg[m] if k != "all"}, key=int):
        idv, g = get("identity", k), get(GT, k)
        for m in sorted(agg):
            v = get(m, k)
            if m in (GT, "identity") or v is None:
                continue
            if g is not None:
                checks.append({"check": f"k={k}: ground truth beats {m}", "pass": g < v, "detail": f"{g:.2f} < {v:.2f}"})
            if idv is not None:
                checks.append({"check": f"k={k}: {m} beats identity", "pass": v < idv, "detail": f"{v:.2f} < {idv:.2f}"})
        v = get("identity", k, "pitch_gt_cents")
        if v is not None:
            checks.append({"check": f"k={k}: identity pitch vs GT reads {100 * int(k):+d} ¢", "pass": abs(v - 100 * int(k)) < 25,
                           "detail": f"{v:+.0f} ¢"})
    return checks


# --------------------------------------------------------------------------------------------- per-string corpus
# `run --strings`: the same scoring, penalty, aggregation and bootstrap over corpus_strings.py, with the per-string
# methods (retune_lab/strings) and the per-string pitch metric (metrics.string_pitch). The "k" of a record is its
# case (dropD, dadgad, ...), so the leaderboard has one table per case.

S_BOOT_SCOPES = [("all", "all items"), ("gt", "with GT"), ("nogt", "no GT (mic)"), ("B", "B model"), ("I", "I IDMT"),
                 ("G", "G hex"), ("M", "M mic"), ("D", "D laptop")]
S_REF_VERSION = 2


def strings_methods() -> dict:
    from .strings import discover

    return discover()


def s_method_kind(name: str, mod=None) -> str:
    if name == GT:
        return "ceiling"
    if getattr(mod, "ORACLE", False):
        return "oracle"
    return "control" if getattr(mod, "CONTROL", False) else "candidate"


def _s_paths(item: dict):
    from .corpus_strings import corpus_dir

    return corpus_dir()


def s_reference_task(item: dict, version: int) -> str:
    from .metrics import reference_analysis, string_reference

    p = paths.out_dir() / "strings" / "_ref" / f"{item['id']}.pkl"
    if p.exists():
        try:
            d = pickle.loads(p.read_bytes())
            if d.get("_corpus") == version and d.get("_v") == S_REF_VERSION:
                return item["id"]
        except Exception:
            pass
    cd = _s_paths(item)
    x = load_mono(cd / item["input"])
    gt = load_mono(cd / item["gt"]) if item["gt"] else None
    notes = json.loads((cd / item["notes"]).read_text())
    ref = reference_analysis(x, gt, notes, item["mono"] and gt is not None)
    ref.update(string_reference(x, gt, notes, item["offsets"]))
    ref["_corpus"], ref["_v"] = version, S_REF_VERSION
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(pickle.dumps(ref))
    return item["id"]


def s_eval_task(method: str, item: dict, with_visqol: bool, version: int, force: bool) -> dict:
    from . import metrics as M

    rec = {"method": method, "item": item["id"], "tier": item["tier"], "k": item["case"], "passage": item["passage"],
           "has_gt": item["gt"] is not None, "voice": item.get("voice", "")}
    try:
        cd = _s_paths(item)
        x = load_mono(cd / item["input"])
        gt = load_mono(cd / item["gt"]) if item["gt"] else None
        ref = pickle.loads((paths.out_dir() / "strings" / "_ref" / f"{item['id']}.pkl").read_bytes())
        notes = json.loads((cd / item["notes"]).read_text())
        if method == GT:
            if gt is None:
                return {**rec, "skipped": "no ground truth"}
            y, meta = gt, {"n_in": len(x), "n_out": len(gt), "secs": 0.0, "finite": True}
        else:
            mod = strings_methods()[method]
            needs = getattr(mod, "NEEDS", ())
            extra = {}
            if "notes" in needs:
                extra["notes"] = notes
            if "stems" in needs:
                if not item.get("stems"):
                    return {**rec, "skipped": "no stems"}
                import soundfile as sf

                extra["stems"] = sf.read(str(cd / item["stems"]), dtype="float32", always_2d=True)[0].T
            key = f"{method_key(mod)}-s{version}"
            out = paths.out_dir() / "strings" / method / f"{item['id']}.wav"
            if force:
                for q in (out, out.with_suffix(".json")):
                    q.unlink(missing_ok=True)

            class _Adapter:  # _produce calls mod.shift(x, sr, semis)
                @staticmethod
                def shift(xx, sr, _semis):
                    return mod.shift_strings(xx, sr, item["open"], item["offsets"], **extra)

            y, meta = _produce(method, _Adapter, x, 0.0, out, key)
        rec["len_ok"] = meta["n_out"] == meta["n_in"]
        rec["len_ratio"] = meta["n_out"] / meta["n_in"]
        rec["finite"] = meta["finite"]
        rec["rtf"] = meta["secs"] / (len(x) / SR)
        rec["secs"] = meta["secs"]
        yf = fit_length(y, len(x))
        k_eq = -float(np.mean(item["offsets"]))
        m = M.score(yf, x, gt, k_eq, notes, item["mono"] and gt is not None, ref, with_visqol=with_visqol)
        m.pop("shift_err_cents", None)  # one requested shift doesn't exist here
        rec.update(m)
        rec.update(M.string_pitch(yf, notes, item["offsets"], ref))
    except Exception as e:
        rec["error"] = f"{type(e).__name__}: {e}"
        rec["traceback"] = traceback.format_exc(limit=6)
    return rec


def s_control_checks(agg: dict) -> list[dict]:
    """Ground truth beats every candidate; the controls (no shift, uniform by the mean or the low string, the
    right masks with the wrong strings' offsets) lose to the baseline method in penalty and in string_ok."""
    checks = []

    def get(m, scope, key="penalty", k="all"):
        return agg.get(m, {}).get(k, {}).get(scope, {}).get(key)

    def check(name, cond, detail):
        checks.append({"check": name, "pass": bool(cond), "detail": detail})

    cands = [m for m in agg if get(m, "all") is not None and m != GT and m in _S_KINDS and _S_KINDS[m] == "candidate"]
    if not cands:
        return checks
    best = min(cands, key=lambda m: get(m, "all"))
    base = "comb" if "comb" in cands else best
    g, b = get(GT, "gt"), get(best, "gt")
    if g is not None and b is not None:
        check(f"ground truth beats the best candidate `{best}` (GT items)", g < b, f"{g:.2f} < {b:.2f}")
    for ctl in [m for m in agg if _S_KINDS.get(m) == "control"]:
        for scope, label in (("gt", "GT items"), ("all", "all items")):
            v, bb = get(ctl, scope), get(base, scope)
            if v is not None and bb is not None:
                check(f"`{base}` beats control `{ctl}` ({label})", bb < v, f"{bb:.2f} < {v:.2f}")
        v, bb = get(ctl, "all", "string_ok"), get(base, "all", "string_ok")
        if v is not None and bb is not None:
            check(f"`{base}` puts more notes on their own string's pitch than `{ctl}`", bb > v, f"{bb:.2f} > {v:.2f}")
    v = get(GT, "gt", "string_ok")
    if v is not None:
        check("ground truth's notes land (string_ok ≈ 1: the metric agrees with its own reference)", v > 0.97, f"{v:.3f}")
    return checks


_S_KINDS: dict = {}


def s_intro(meta: dict) -> list[str]:
    return [
        "# Retune per-string leaderboard", "",
        f"Per-string corpus v{meta['corpus_version']}: {meta['n_items']} items ({meta['tiers']}), cases {meta['ks']}. "
        f"Generated {meta['when']} by `python -m retune_lab.run --strings`. Lower penalty is better. Each string moves by "
        "its own offset (cases in `corpus_strings.py`); `ground_truth` is the take really played in the target tuning "
        "(tiers B, I and their laptop copies) or, on tier G, the six hexaphonic string channels each shifted by their "
        "own offset with the default uniform shifter (a reference, not a real take). `oracle_*` methods use the true "
        "notes or the true per-string stems: upper bounds for mask-based methods, not candidates.", "",
        "**string ok** = per-string pitch: for each annotated note, whether the output's harmonic salience (over the "
        "note's steady part) is higher at the note's own target (source pitch + its string's offset) than at every "
        "place another string's offset, or no shift, would have put it; scored only where the reference makes that "
        "call clearly. It is the mean of the landing rates of notes on moved strings and on unmoved strings, so doing "
        "nothing scores about 0.5. It adds (1 − string ok) / 0.1 to the penalty (capped at 10, like every "
        "component). Uniform cases have no wrong string, so only the no-shift alternative counts there.", "",
    ]


def main_strings(a) -> int:
    from .corpus_strings import VERSION, build

    man = build(force=False)
    items = man["items"]
    tiers = set(a.tiers.split(",")) if a.tiers != "A,B,C,D" else {"B", "I", "G", "M", "D"}
    items = [i for i in items if i["tier"] in tiers]
    if a.items:
        subs = a.items.split(",")
        items = [i for i in items if any(s in i["id"] for s in subs)]
    if a.cases:
        cs = set(a.cases.split(","))
        items = [i for i in items if i["case"] in cs]
    avail = strings_methods()
    names = a.methods.split(",") if a.methods else [*avail, GT]
    unknown = [n for n in names if n != GT and n not in avail]
    if unknown:
        print(f"unknown per-string methods: {unknown}; available: {sorted(avail)}", file=sys.stderr)
        return 2
    kinds = {n: s_method_kind(n, avail.get(n)) for n in names}
    for v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "NUMBA_NUM_THREADS"):
        os.environ.setdefault(v, "2")
    t0 = time.time()
    print(f"{len(items)} per-string items x {len(names)} methods, {a.jobs} jobs")
    with ProcessPoolExecutor(max_workers=a.jobs) as ex:
        list(ex.map(s_reference_task, items, [VERSION] * len(items)))
        print(f"  reference analysis done ({time.time() - t0:.0f} s)")
        futs = [ex.submit(s_eval_task, m, it, not a.no_visqol, VERSION, a.force) for m in names for it in items]
        records = []
        for i, f in enumerate(as_completed(futs), 1):
            r = f.result()
            records.append(r)
            if "error" in r:
                print(f"  ! {r['method']} {r['item']}: {r['error']}")
            if i % 50 == 0:
                print(f"  {i}/{len(futs)} ({time.time() - t0:.0f} s)")
    prev_p = paths.RESULTS_DIR / "strings-results.json"
    if not a.fresh and prev_p.exists():
        try:
            prev = json.loads(prev_p.read_text())
            if prev["meta"].get("corpus_version") == VERSION:
                ids = {i["id"] for i in items}
                kept = [r for r in prev["items"] if r["method"] not in names and r["item"] in ids]
                for m in {r["method"] for r in kept}:
                    if m == GT or m in avail:
                        kinds[m] = prev["meta"]["kinds"].get(m, s_method_kind(m, avail.get(m)))
                records += [r for r in kept if r["method"] in kinds]
        except Exception as e:
            print(f"  (could not merge previous results: {e})")
    records.sort(key=lambda r: (r["method"], r["item"]))
    _S_KINDS.clear()
    _S_KINDS.update(kinds)
    from collections import Counter

    meta = {
        "corpus_version": VERSION, "n_items": len(items),
        "tiers": ", ".join(f"{t}: {n}" for t, n in sorted(Counter(i["tier"] for i in items).items())),
        "ks": sorted({i["case"] for i in items}), "when": time.strftime("%Y-%m-%d %H:%M"), "kinds": kinds,
        "descriptions": {n: getattr(avail.get(n), "LABEL", "") for n in kinds if n in avail},
        "visqol": not a.no_visqol, "wall_s": round(time.time() - t0, 1),
        "errors": [{"method": r["method"], "item": r["item"], "error": r["error"]} for r in records if "error" in r],
    }
    meta["intro"] = s_intro(meta)
    meta["titles"] = (("gt", "items with ground truth or a hex reference (B, I, G and their laptop-mic copies)"),
                      ("nogt", "GuitarSet microphone takes (no ground truth; per-string pitch against annotations)"))
    unit = "Resampling unit: a passage, with all its cases and its laptop-mic copy (they are not independent). "
    res = write_outputs(records, meta, prefix="strings-", checks_fn=s_control_checks, boot_scopes=S_BOOT_SCOPES, boot_unit=unit)
    print(res["md"])
    print(f"done in {time.time() - t0:.0f} s -> {paths.RESULTS_DIR}")
    return 0 if all(c["pass"] for c in res["checks"]) else 1


# --------------------------------------------------------------------------------------------- main


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--methods", help="comma list (default: every method file + ground_truth)")
    ap.add_argument("--tiers", default="A,B,C,D")
    ap.add_argument("--k", default="2,4")
    ap.add_argument("--items", help="only items whose id contains one of these comma-separated substrings")
    ap.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1))
    ap.add_argument("--no-visqol", action="store_true", help="skip ViSQOL (the slowest metric)")
    ap.add_argument("--force", action="store_true", help="recompute method outputs even if cached")
    ap.add_argument("--fresh", action="store_true", help="don't carry over earlier results of methods not run now")
    ap.add_argument("--report-only", action="store_true", help="re-aggregate results.json (+ listening ratings) and rebuild pages")
    ap.add_argument("--no-report", action="store_true", help="skip the HTML report and listening page")
    ap.add_argument("--pages", action="store_true", help="with --report-only: also rebuild the HTML report and listening page (needs the outputs)")
    ap.add_argument("--strings", action="store_true", help="the per-string corpus and methods (results/strings-*)")
    ap.add_argument("--up", action="store_true", help="the upward-shift side corpus, k = -1, -2 (results/up-*)")
    ap.add_argument("--cases", help="with --strings: only these cases (comma list, e.g. dropD,dadgad)")
    a = ap.parse_args(argv)
    sys.stdout.reconfigure(line_buffering=True)
    if a.strings:
        return main_strings(a)

    if a.report_only:
        data = json.loads((paths.RESULTS_DIR / "results.json").read_text())
        lp = paths.out_dir() / "results.local.json"
        if lp.exists():
            data["items"] += json.loads(lp.read_text())["items"]
        res = write_outputs(data["items"], data["meta"])
        print(res["md"])
        if a.pages:
            _pages(data["items"], data["meta"], res, rebuild_audio=True)
        return 0

    from .corpus import CORPUS_VERSION, UP_KS, UP_VERSION, build_up, load_manifest

    prefix = "up-" if a.up else ""
    if a.up:  # the upward-shift side corpus: its own version, results in results/up-*
        man, CORPUS_VERSION = build_up(), UP_VERSION
        ks = set(UP_KS) if a.k == "2,4" else {int(k) for k in a.k.split(",")}
    else:
        man = load_manifest()
        ks = {int(k) for k in a.k.split(",")}
    tiers = set(a.tiers.split(","))
    items = [i for i in man["items"] if i["tier"] in tiers and i["k"] in ks]
    if a.items:
        subs = a.items.split(",")
        items = [i for i in items if any(s in i["id"] for s in subs)]
    avail = methods_available()
    names = a.methods.split(",") if a.methods else [*avail, GT]
    unknown = [n for n in names if n != GT and n not in avail]
    if unknown:
        print(f"unknown methods: {unknown}; available: {sorted(avail)}", file=sys.stderr)
        return 2
    kinds = {n: method_kind(n, avail.get(n)) for n in names}

    # keep BLAS/OpenMP from multiplying threads across worker processes
    for v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "NUMBA_NUM_THREADS"):
        os.environ.setdefault(v, "2")

    t0 = time.time()
    print(f"{len(items)} items x {len(names)} methods, {a.jobs} jobs")
    with ProcessPoolExecutor(max_workers=a.jobs) as ex:
        list(ex.map(reference_task, items, [CORPUS_VERSION] * len(items)))
        print(f"  reference analysis done ({time.time() - t0:.0f} s)")
        futs = [ex.submit(eval_task, m, it, not a.no_visqol, CORPUS_VERSION, a.force) for m in names for it in items]
        records = []
        for i, f in enumerate(as_completed(futs), 1):
            r = f.result()
            records.append(r)
            if "error" in r:
                print(f"  ! {r['method']} {r['item']}: {r['error']}")
            if i % 50 == 0:
                print(f"  {i}/{len(futs)} ({time.time() - t0:.0f} s)")
    # keep earlier results of methods not re-run this time (same corpus, same items), so `--methods new` adds a row
    prev_p = paths.RESULTS_DIR / f"{prefix}results.json"
    if not a.fresh and prev_p.exists():
        try:
            prev = json.loads(prev_p.read_text())
            lp = paths.out_dir() / f"{prefix}results.local.json"
            if lp.exists():
                prev["items"] += json.loads(lp.read_text())["items"]
            if prev["meta"].get("corpus_version") == CORPUS_VERSION:
                ids = {i["id"] for i in items}
                kept = [r for r in prev["items"] if r["method"] not in names and r["item"] in ids]
                for m in {r["method"] for r in kept}:
                    if m == GT or m in avail:
                        kinds[m] = prev["meta"]["kinds"].get(m, method_kind(m, avail.get(m)))
                records += [r for r in kept if r["method"] in kinds]
        except Exception as e:
            print(f"  (could not merge previous results: {e})")
    records.sort(key=lambda r: (r["method"], r["item"]))
    from collections import Counter

    meta = {
        "corpus_version": CORPUS_VERSION,
        "n_items": len(items),
        "tiers": ", ".join(f"{t}: {n}" for t, n in sorted(Counter(i["tier"] for i in items).items())),
        "ks": sorted(ks),
        "when": time.strftime("%Y-%m-%d %H:%M"),
        "kinds": kinds,
        "descriptions": {n: getattr(avail.get(n), "DESCRIPTION", "") for n in kinds if n in avail},
        "visqol": not a.no_visqol,
        "wall_s": round(time.time() - t0, 1),
        "errors": [{"method": r["method"], "item": r["item"], "error": r["error"]} for r in records if "error" in r],
    }
    if a.up:
        meta["intro"] = ["# Retune leaderboard: shifting up", "",
                         f"Side corpus v{UP_VERSION} (`corpus.build_up`): {meta['n_items']} items ({meta['tiers']}), "
                         f"k = {meta['ks']} (k < 0: the ground truth is the same passage really played |k| semitones "
                         f"higher). Generated {meta['when']} by `python -m retune_lab.run --up`. Lower penalty is better.", ""]
    res = write_outputs(records, meta, prefix=prefix, checks_fn=up_control_checks if a.up else None)
    print(res["md"])
    print(f"done in {time.time() - t0:.0f} s -> {paths.RESULTS_DIR}")
    if not a.no_report and not a.up:
        _pages(records, meta, res, rebuild_audio=True)
    return 0 if all(c["pass"] for c in res["checks"]) else 1


def _pages(records, meta, res, rebuild_audio: bool) -> None:
    try:
        from . import report

        p = report.build(records, meta, res)
        print(f"report: {p}")
    except Exception:
        traceback.print_exc()
    if rebuild_audio:
        try:
            from . import listen

            p = listen.build(meta)
            print(f"listening page: {p}  (serve with: uv run python -m retune_lab.listen serve)")
        except Exception:
            traceback.print_exc()


if __name__ == "__main__":
    sys.exit(main())
