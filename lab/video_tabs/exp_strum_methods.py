"""The ways tried (exp_strum.py runs them): each takes a clip's evidence and gives the notes it would write."""
import numpy as np
from video_tabs import judge; import exp_strum_features as strum
from exp_strum_features import *


def pick(T, K, s, bar, gap=.06):
    """best first by margin over its own bar"""
    q = s - bar; i = np.flatnonzero(q >= 0); C = [(int(T[j]), int(K[j])) for j in i]; keep = judge.select(C, q[i], 0, gap); return [dict(t=T[i[j]] / FPS, midi=int(K[i[j]]) + LOW, conf=float(s[i[j]])) for j in keep]


def crowd(T, K, s, w=4, a=.35, b=.3):
    """how many other pitches surely start within w frames of each candidate"""
    u = np.clip((s - a) / b, 0, 1); o = np.zeros(len(T))
    for i in range(len(T)):
        n = (np.abs(T - T[i]) <= w) & (K != K[i])
        if n.any(): z = {}; [z.__setitem__(k, max(z.get(k, 0), v)) for k, v in zip(K[n], u[n])]; o[i] = sum(z.values())
    return o


def lift(p, bar=.5, held=.15, drop=.0, full=2., r=0, free=False, w=W5, ww=4, back=0., hand=0., k=9., a=.35, b=.3, start=1., held2=.5):
    """hand rule: with others the bar falls by up to `drop` and a ringing pitch owes less. back: the same chord elsewhere has this note; hand: a common shape has it"""
    T, K, s, O, N, P, A = candidates(p, w, r); c = crowd(T, K, s, ww, a, b) if drop or free or back or hand else np.zeros(len(T)); u = np.clip((c - start) / max(full - start, 1e-3), 0, 1); h = held * (before(N, T, K) > held2) * (1 - u * free)
    if back: z, q = again(O, T, K); s = s + back * u * np.minimum(q, 1) * np.clip(z - s, 0, .5)
    if hand: s = s + hand * u * np.clip(company(T, K, 1 / (1 + np.exp(-k * (s - bar + drop * u))))[:, 1], -4, 4) / 4
    return pick(T, K, s, bar - drop * u + h)


def shape(p, bar=.5, held=.15, drop=0., full=2., free=0, r=0, k=9., trust=.6, eps=.05, thr=.5, none=.02):
    """hand evidence, then only what a hand can hold"""
    T, K, s, O, N, P, A = candidates(p, r=r); c = crowd(T, K, s) if drop or free else np.zeros(len(T)); u = np.clip((c - 1) / max(full - 1, 1e-3), 0, 1); h = held * (before(N, T, K) > .5) * (1 - u * free); q = 1 / (1 + np.exp(-k * (s - bar + drop * u - h))); return pick(T, K, voicing(T, K, q, trust, eps, none), thr)


def relative(p, rho=.5, least=.25, bar=.55, held=.15, start=2., full=3., r=2):
    """in a strum the bar is a share of how clearly its other notes were heard, so faint strums keep their faint notes and clear ones stay strict"""
    T, K, s, O, N, P, A = candidates(p, W5, r); u = np.clip((crowd(T, K, s) - start) / max(full - start, 1e-3), 0, 1); m = np.zeros(len(T))
    for i in np.flatnonzero(u > 0): q = (np.abs(T - T[i]) <= 4) & (K != K[i]) & (s > .35); m[i] = np.median(s[q]) if q.any() else 1
    need = (1 - u) * bar + u * np.clip(rho * m, least, bar); return pick(T, K, s, need + held * (before(N, T, K) > .5) * (1 - u))


def rule(p, **k):
    """the same, as it would ship"""
    c, N, z, I, _ = strum.rule(p, **k); return [dict(c[i], conf=float(z[i])) for i in I]


def run(name, p):
    """name:key=value;key=value"""
    f, _, a = name.partition(":"); k = {x.split("=")[0]: eval(x.split("=")[1]) for x in a.split(";") if x}; return globals()[f](p, **k)
