"""Blind A/B listening page.

    uv run python -m retune_lab.listen build          # (the runner does this) clips + page in .cache/retune/listen/
    uv run python -m retune_lab.listen serve [--open] # http://127.0.0.1:8765, saves ratings to listen/ratings.json

For each item: the original (labelled, at its own pitch) and, under shuffled letters, ground truth (a hidden
reference, when there is one), the contenders in LISTEN_METHODS and librosa_pv as a low anchor. All clips are
loudness-matched to the original so level doesn't vote. Rate 1-5 and leave a note; ratings are saved by opaque
clip id and only key.json (which the page never loads) says which method made which clip. The runner folds the
ratings into the leaderboard (`python -m retune_lab.run --report-only`).
"""

from __future__ import annotations

import argparse
import json
import secrets
import shutil
import sys
import threading
import time
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

from . import paths
from .audio import fit_length, load_mono, write_wav16

# ~10 minutes: mostly laptop-mic copies (D) and real recordings (C), one real-ground-truth and one model item
LISTEN_ITEMS = [
    "D/lap_gs_04_rock1_90_c_solo/k4",
    "D/lap_gs_00_ss3_84_bb_comp/k2",
    "D/lap_idmt_LP_gsphrase/k2",
    "D/lap_model_chugs/k4",
    "C/gs_03_rock1_90_c_comp/k2",
    "C/stem_nirvana-the-man-who-sold-the-world/k4",
    "A/idmt_FS_power/k4",
    "B/model_lead/k2",
]
# the contenders, plus librosa_pv as the low anchor; ground truth joins as a hidden reference where it exists
LISTEN_METHODS = [
    "rb_r3_hybrid", "signalsmith_hybrid", "rb_r3_hybrid_tx", "cqt_shift_env", "pghi_env", "discoder_hybrid", "librosa_pv",
]


def _loudness_match(y: np.ndarray, target_lufs: float) -> np.ndarray:
    from .metrics import lufs

    lv = lufs(y)
    if np.isfinite(lv) and np.isfinite(target_lufs):
        y = y * 10 ** ((target_lufs - lv) / 20)
    peak = float(np.max(np.abs(y)))
    return y / peak * 0.98 if peak > 0.98 else y


def build(meta: dict | None = None, methods: list[str] | None = None, items: list[str] | None = None) -> Path:
    from .corpus import load_manifest
    from .methods import discover
    from .metrics import lufs

    ld = paths.listen_dir()
    clips_dir = ld / "clips"
    if clips_dir.exists():
        shutil.rmtree(clips_dir)
    clips_dir.mkdir(parents=True)
    keyp = ld / "key.json"
    key = json.loads(keyp.read_text()) if keyp.exists() else {"clips": {}}  # cumulative: old ratings stay resolvable
    avail = discover()
    cands = [m for m in (methods or LISTEN_METHODS) if m in avail]
    rng = np.random.default_rng(secrets.randbits(32))
    items_m = {i["id"]: i for i in load_manifest()["items"]}
    cd = paths.corpus_dir()
    page_items = []
    for iid in items or LISTEN_ITEMS:
        it = items_m.get(iid)
        if it is None:
            continue
        x = load_mono(cd / it["input"])
        target = lufs(x)
        sources = []
        if it["gt"]:
            sources.append(("ground_truth", load_mono(cd / it["gt"])))
        for m in cands:
            p = paths.out_dir() / m / f"{iid}.wav"
            if p.exists():
                sources.append((m, fit_length(load_mono(p), len(x))))
        if len(sources) < 2:
            continue
        order = rng.permutation(len(sources))
        clips = []
        orig_name = f"{iid.replace('/', '_')}_orig.wav"
        write_wav16(clips_dir / orig_name, _loudness_match(x, target))
        for letter_i, j in enumerate(order):
            m, y = sources[j]
            cid = secrets.token_hex(5)
            write_wav16(clips_dir / f"{cid}.wav", _loudness_match(y, target))
            key["clips"][cid] = {"item": iid, "method": m, "built": time.strftime("%Y-%m-%d %H:%M")}
            clips.append({"id": cid, "label": chr(65 + letter_i), "src": f"clips/{cid}.wav"})
        page_items.append({"item": iid, "desc": it["desc"], "k": it["k"], "orig": f"clips/{orig_name}", "clips": clips})
    keyp.write_text(json.dumps(key, indent=1))
    (ld / "items.json").write_text(json.dumps(page_items))
    (ld / "index.html").write_text(PAGE.replace("__ITEMS__", json.dumps(page_items)))
    return ld / "index.html"


PAGE = r"""<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Retune blind test</title>
<style>
:root{--bg:#fbfaf7;--fg:#1d1c1a;--muted:#6b6860;--line:#e4e1d9;--card:#fff;--accent:#9a4b16;--sel:#f3e3d6}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#161513;--fg:#ece9e2;--muted:#a19d93;--line:#2f2d29;--card:#1f1e1b;--accent:#e39a5c;--sel:#3a2a1d}}
:root[data-theme="dark"]{--bg:#161513;--fg:#ece9e2;--muted:#a19d93;--line:#2f2d29;--card:#1f1e1b;--accent:#e39a5c;--sel:#3a2a1d}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:880px;margin:0 auto;padding:24px 16px 96px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:0}
.muted{color:var(--muted)}section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;margin:18px 0}
.orig{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:8px 0 4px}audio{width:100%;max-width:420px;height:34px}
.clip{display:grid;grid-template-columns:28px 1fr;gap:4px 10px;padding:10px 0;border-top:1px solid var(--line)}
.letter{font-weight:700;font-size:18px;color:var(--accent)}.rate{display:flex;gap:4px;flex-wrap:wrap;align-items:center}
.rate button{min-width:40px;height:34px;border:1px solid var(--line);background:transparent;color:var(--fg);border-radius:6px;font:inherit;cursor:pointer}
.rate button.on{background:var(--sel);border-color:var(--accent);font-weight:600}
.note{width:100%;border:1px solid var(--line);background:transparent;color:var(--fg);border-radius:6px;padding:6px 8px;font:inherit}
.bar{position:fixed;left:0;right:0;bottom:0;background:var(--card);border-top:1px solid var(--line);padding:10px 16px;display:flex;gap:12px;align-items:center;justify-content:center}
.bar button{height:36px;padding:0 18px;border-radius:6px;border:1px solid var(--accent);background:var(--accent);color:#fff;font:inherit;cursor:pointer}
</style></head><body><main>
<h1>Retune: blind listening test</h1>
<p class=muted>Each item: the original recording at its own pitch, then several versions shifted down by k semitones under shuffled letters (one may be the real thing played lower). Rate how natural and true to the playing each one sounds: 5 = indistinguishable from a real guitar in that tuning, 1 = obviously processed or wrong. Levels are matched. Notes help: "smeared attack", "phasey", "wrong pitch", "laggy".</p>
<div id=items></div>
</main>
<div class=bar><span id=status class=muted>not saved yet</span><button id=save>Save ratings</button></div>
<script>
const ITEMS = __ITEMS__;
const KEY = "retune-listen-draft";
let draft = {};
try { draft = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) { draft = {}; }
function keep() { try { localStorage.setItem(KEY, JSON.stringify(draft)); } catch (e) {} }
const root = document.getElementById("items");
for (const it of ITEMS) {
  const s = document.createElement("section");
  s.innerHTML = `<h2>${it.item}</h2><div class=muted>${it.desc} — shifted down ${it.k} semitones</div>
    <div class=orig><b>Original</b><audio controls preload=none src="${it.orig}"></audio></div>`;
  for (const c of it.clips) {
    const d = draft[c.id] || {};
    const row = document.createElement("div");
    row.className = "clip";
    row.innerHTML = `<div class=letter>${c.label}</div><div><audio controls preload=none src="${c.src}"></audio>
      <div class=rate>${[1,2,3,4,5].map(n => `<button data-n=${n} class="${d.rating===n?'on':''}">${n}</button>`).join("")}</div>
      <input class=note placeholder="note (optional)" value="${(d.note||'').replace(/"/g,'&quot;')}"></div>`;
    row.querySelectorAll("button").forEach(b => b.onclick = () => {
      draft[c.id] = {...(draft[c.id]||{}), rating: +b.dataset.n, item: it.item};
      row.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); keep(); dirty();
    });
    row.querySelector(".note").oninput = e => { draft[c.id] = {...(draft[c.id]||{}), note: e.target.value, item: it.item}; keep(); dirty(); };
    s.appendChild(row);
  }
  root.appendChild(s);
}
// only one clip plays at a time
document.addEventListener("play", e => document.querySelectorAll("audio").forEach(a => { if (a !== e.target) a.pause(); }), true);
const st = document.getElementById("status");
function dirty() { st.textContent = "unsaved changes"; }
document.getElementById("save").onclick = async () => {
  const ratings = Object.entries(draft).map(([clip, d]) => ({clip, item: d.item, rating: d.rating ?? null, note: d.note || ""}));
  try {
    const r = await fetch("api/ratings", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({ratings})});
    st.textContent = r.ok ? `saved ${ratings.filter(x => x.rating).length} ratings` : `save failed (${r.status})`;
  } catch (e) { st.textContent = "save failed: is `python -m retune_lab.listen serve` running?"; }
};
</script></body></html>
"""


class _Handler(SimpleHTTPRequestHandler):
    lock = threading.Lock()

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(paths.listen_dir()), **kw)

    def log_message(self, fmt, *args):  # quiet
        pass

    def do_POST(self):
        if self.path.rstrip("/") != "/api/ratings":
            self.send_error(404)
            return
        n = int(self.headers.get("Content-Length", 0))
        if n > 2_000_000:
            self.send_error(413)
            return
        try:
            body = json.loads(self.rfile.read(n))
            incoming = body["ratings"]
            assert isinstance(incoming, list)
        except Exception:
            self.send_error(400)
            return
        rp = paths.listen_dir() / "ratings.json"
        with self.lock:
            cur = json.loads(rp.read_text()) if rp.exists() else {"ratings": []}
            byclip = {r["clip"]: r for r in cur["ratings"]}
            now = time.strftime("%Y-%m-%d %H:%M:%S")
            for r in incoming:
                if not isinstance(r, dict) or not isinstance(r.get("clip"), str):
                    continue
                rating = r.get("rating")
                rating = int(rating) if isinstance(rating, (int, float)) and 1 <= rating <= 5 else None
                byclip[r["clip"]] = {"clip": r["clip"], "item": str(r.get("item", ""))[:200], "rating": rating,
                                     "note": str(r.get("note", ""))[:2000], "saved": now}
            rp.write_text(json.dumps({"ratings": list(byclip.values())}, indent=1))
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"ok":true}')


def serve(port: int, open_browser: bool) -> None:
    ld = paths.listen_dir()
    if not (ld / "index.html").exists():
        sys.exit(f"no listening page at {ld}; run the eval (or `python -m retune_lab.listen build`) first")
    srv = ThreadingHTTPServer(("127.0.0.1", port), _Handler)
    url = f"http://127.0.0.1:{port}/"
    print(f"listening page: {url}  (ratings -> {ld / 'ratings.json'}; Ctrl-C to stop)")
    if open_browser:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("--methods", help="comma list (default: LISTEN_METHODS)")
    b.add_argument("--items", help="comma list of item ids (default: LISTEN_ITEMS)")
    s = sub.add_parser("serve")
    s.add_argument("--port", type=int, default=8765)
    s.add_argument("--open", action="store_true")
    a = ap.parse_args(argv)
    if a.cmd == "build":
        print(build(methods=a.methods.split(",") if a.methods else None, items=a.items.split(",") if a.items else None))
    else:
        serve(a.port, a.open)
    return 0


if __name__ == "__main__":
    sys.exit(main())
