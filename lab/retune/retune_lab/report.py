"""HTML report: the leaderboard, the negative-control checks, and log-frequency spectrograms (input, ground
truth, every method) with players for a few items, so artefacts can be seen as well as measured.

Written to .cache/retune/report/index.html by the runner.
"""

from __future__ import annotations

import html
import json
import shutil
from pathlib import Path

import numpy as np

from . import paths
from .audio import SR, fit_length, load_mono, write_wav16

SHOW_ITEMS = [
    "A/idmt_FS_riff/k4",
    "A/idmt_ibanez_chords/k2",
    "B/model_chugs/k4",
    "B/model_open/k2",
    "B/model_lead/k4",
    "C/gs_04_rock1_90_c_solo/k4",
    "D/lap_idmt_LP_gsphrase/k2",
]

CSS = """
:root{--bg:#fbfaf7;--fg:#1d1c1a;--muted:#6b6860;--line:#e4e1d9;--card:#fff;--accent:#9a4b16;--ok:#2f7a3b;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#161513;--fg:#ece9e2;--muted:#a19d93;--line:#2f2d29;--card:#1f1e1b;--accent:#e39a5c;--ok:#7bc58a;--bad:#f2867d}}
:root[data-theme="dark"]{--bg:#161513;--fg:#ece9e2;--muted:#a19d93;--line:#2f2d29;--card:#1f1e1b;--accent:#e39a5c;--ok:#7bc58a;--bad:#f2867d}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:1200px;margin:0 auto;padding:24px 16px 64px}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 8px}
h3{font-size:14px;margin:20px 0 6px}.muted{color:var(--muted)}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
.tw{overflow-x:auto}th,td{padding:4px 8px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}th{font-weight:600;color:var(--muted)}
td:nth-child(2),th:nth-child(2),td:nth-child(3),th:nth-child(3){text-align:left}.pass{color:var(--ok)}.fail{color:var(--bad);font-weight:600}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px}.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px}
.card img{width:100%;display:block;border-radius:4px}.card audio{width:100%;height:32px;margin-top:6px}.card b{font-size:13px}
code{font-size:12px}
"""


def _spectrogram_png(x: np.ndarray, path: Path, title: str) -> None:
    import librosa
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    S = np.abs(librosa.stft(x, n_fft=4096, hop_length=256))
    D = 20 * np.log10(S + 1e-9)
    D = np.maximum(D, D.max() - 80)
    f = np.fft.rfftfreq(4096, 1 / SR)
    t = np.arange(D.shape[1]) * 256 / SR
    sel = (f >= 40) & (f <= 10000)
    fig, ax = plt.subplots(figsize=(5.4, 2.4), dpi=110)
    ax.pcolormesh(t, f[sel], D[sel], shading="auto", cmap="magma", rasterized=True)
    ax.set_yscale("log")
    ax.set_yticks([50, 100, 200, 500, 1000, 2000, 5000, 10000])
    ax.set_yticklabels(["50", "100", "200", "500", "1k", "2k", "5k", "10k"], fontsize=7)
    ax.tick_params(axis="x", labelsize=7)
    ax.set_title(title, fontsize=8)
    fig.tight_layout(pad=0.3)
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path)
    plt.close(fig)


def _table(agg: dict, k: str, scope: str, kinds: dict) -> str:
    from .run import LEAD_METRICS, _fmt

    rows = [(m, agg[m][k][scope]) for m in agg if k in agg[m] and scope in agg[m][k]]
    if not rows:
        return ""
    rows.sort(key=lambda r: r[1].get("penalty", 1e9))
    cols = [c for c in LEAD_METRICS if any(c[0] in d for _, d in rows)]
    h = ["<div class=tw><table><tr><th>#</th><th>method</th><th>kind</th>"] + [f"<th>{html.escape(c[1])}</th>" for c in cols] + ["<th>len</th><th>n</th></tr>"]
    for i, (m, d) in enumerate(rows, 1):
        h.append(f"<tr><td>{i}</td><td><code>{html.escape(m)}</code></td><td>{kinds.get(m, '')}</td>")
        h += [f"<td>{_fmt(d.get(c[0]), c[2])}</td>" for c in cols]
        h.append(f"<td>{'ok' if d.get('len_ok', True) else '<span class=fail>wrong</span>'}</td><td>{d['n']}</td></tr>")
    h.append("</table></div>")
    return "".join(h)


def build(records: list[dict], meta: dict, res: dict) -> Path:
    rd = paths.report_dir()
    if rd.exists():
        shutil.rmtree(rd)
    (rd / "img").mkdir(parents=True)
    (rd / "audio").mkdir()
    agg, checks = res["agg"], res["checks"]
    kinds = meta["kinds"]
    out = [f"<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
           f"<title>Retune report</title><style>{CSS}</style></head><body><main>"]
    out.append("<h1>Retune report</h1>")
    out.append(f"<p class=muted>Corpus v{meta['corpus_version']}, {meta['n_items']} items ({html.escape(meta['tiers'])}), "
               f"generated {meta['when']}. Lower penalty is better; ground truth is the ceiling. Round-trip is reported, never ranked.</p>")
    for k in sorted({k for m in agg for k in agg[m]}, key=lambda s: (s == "all", s)):
        for scope, title in (("gt", "with ground truth"), ("nogt", "real recordings, no ground truth")):
            t = _table(agg, k, scope, kinds)
            if t:
                out.append(f"<h2>k = {k}: {title}</h2>{t}")
    npass = sum(c["pass"] for c in checks)
    out.append(f"<h2>Negative controls: {npass}/{len(checks)} pass</h2><ul>")
    for c in checks:
        cls = "pass" if c["pass"] else "fail"
        out.append(f"<li><span class={cls}>{'PASS' if c['pass'] else 'FAIL'}</span> {html.escape(c['check'])} <span class=muted>({html.escape(c['detail'])})</span></li>")
    out.append("</ul>")

    from .corpus import load_manifest

    items = {i["id"]: i for i in load_manifest()["items"]}
    # spectrograms for the methods worth looking at: the listening set and the bootstrap top 8 over all items
    from .listen import LISTEN_METHODS

    top = [r["method"] for r in res.get("boot", {}).get("all", {}).get("rows", [])]
    have = {r["method"] for r in records}
    methods = [m for m in dict.fromkeys([*top, *LISTEN_METHODS]) if m in have]
    byitem = {(r["method"], r["item"]): r for r in records}
    out.append("<h2>Spectrograms (log frequency, 80 dB range)</h2>")
    cd = paths.corpus_dir()
    for iid in SHOW_ITEMS:
        it = items.get(iid)
        if it is None:
            continue
        x = load_mono(cd / it["input"])
        clips = [("input (original pitch)", x)]
        if it["gt"]:
            clips.append(("ground truth", load_mono(cd / it["gt"])))
        for m in methods:
            p = paths.out_dir() / m / f"{iid}.wav"
            if p.exists():
                clips.append((m, fit_length(load_mono(p), len(x))))
        out.append(f"<h3>{html.escape(iid)} <span class=muted>{html.escape(it['desc'])}</span></h3><div class=grid>")
        for j, (label, y) in enumerate(clips):
            stem = f"{iid.replace('/', '_')}_{j}"
            _spectrogram_png(y, rd / "img" / f"{stem}.png", label)
            peak = float(np.max(np.abs(y))) or 1.0
            write_wav16(rd / "audio" / f"{stem}.wav", y / max(peak, 1.0))
            r = byitem.get((label, iid), {})
            facts = []
            for key, lab, fmt in (("penalty", "penalty", "{:.2f}"), ("pitch_gt_cents", "pitch", "{:+.0f}¢"), ("shift_err_cents", "shift err", "{:+.0f}¢"), ("logmel_db", "log-mel", "{:.1f} dB")):
                if r.get(key) is not None:
                    facts.append(f"{lab} {fmt.format(r[key])}")
            out.append(f"<div class=card><b>{html.escape(label)}</b> <span class=muted>{' · '.join(facts)}</span>"
                       f"<img src='img/{stem}.png' alt='{html.escape(label)} spectrogram' loading=lazy>"
                       f"<audio controls preload=none src='audio/{stem}.wav'></audio></div>")
        out.append("</div>")
    out.append("</main></body></html>")
    (rd / "index.html").write_text("\n".join(out))
    (rd / "meta.json").write_text(json.dumps(meta, default=str))
    return rd / "index.html"
