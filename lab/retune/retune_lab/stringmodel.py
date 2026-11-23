"""A physical (modal) string model for exact ground truth (corpus tier B).

Each note is the modal solution of a stiff, damped string: partial n sits at
    f_n = n * f0 * sqrt(1 + B n^2)
(B = inharmonicity, which rises as tension drops, so a string tuned down is measurably more inharmonic),
with an amplitude set by where it was picked and where the pickup sits (sin(n pi beta) comb filters), a
brightness set by the pick's velocity, and a frequency-dependent decay sigma_n = b1 + b3 f_n^2 (much faster
under a palm mute). Bends, slides and vibrato move f0(t); the phase of every partial follows it.

A riff is rendered note for note with the same seed in every tuning, so the drop C# take and the drop B / drop A
takes are the same performance: same timing, velocities, pick noise (which does not change with tuning), same
amp and same fixed body/cab response. Only the strings change. That's what makes formant behaviour testable:
the cab's resonances must stay where they are, only the partials move.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .audio import SR, apply_chain

# Standard-tuning inharmonicity of a typical 10-52 set, low string first.
B_STD = np.array([8e-5, 6e-5, 5e-5, 1.3e-4, 9e-5, 6e-5])
STD_MIDI = np.array([40, 45, 50, 55, 59, 64], float)

DROP_CSHARP = [37, 44, 49, 54, 58, 63]


def drop_tuning(semitones_down_from_drop_csharp: int) -> list[float]:
    return [m - semitones_down_from_drop_csharp for m in DROP_CSHARP]


def midi_hz(m: float | np.ndarray) -> float | np.ndarray:
    return 440.0 * 2.0 ** ((np.asarray(m) - 69.0) / 12.0)


@dataclass
class Note:
    t: float  # onset, s
    string: int  # 0 = lowest
    fret: float
    dur: float | None = None  # time until the fretting hand releases it; None = ring
    vel: float = 0.8
    mute: bool = False  # palm mute
    bend: tuple[float, float, float] | None = None  # (start offset s, rise s, semitones)
    release_bend: float | None = None  # offset s at which the bend returns to 0 (over the same rise)
    slide: tuple[float, float, float] | None = None  # (start offset s, glide s, target fret)
    vibrato: tuple[float, float, float] | None = None  # (start offset s, rate Hz, depth semitones)
    meta: dict = field(default_factory=dict)


VOICES = {
    # (pre-gain into tanh or None for clean, post chain)
    "clean": (
        1.2,
        [
            ("highpass", 70, 0.707),
            ("peak", 150, 0.9, 3.0),
            ("peak", 500, 0.8, -3.0),
            ("peak", 2200, 1.0, 4.0),
            ("lowpass", 6000, 0.707),
            ("lowpass", 6000, 0.707),
        ],
    ),
    "od": (
        5.0,
        [
            ("highpass", 80, 0.707),
            ("peak", 110, 1.2, 5.0),
            ("peak", 450, 0.9, -4.0),
            ("peak", 2600, 1.3, 5.0),
            ("lowpass", 5000, 0.707),
            ("lowpass", 5000, 0.707),
        ],
    ),
    "dist": (
        30.0,
        [
            ("highpass", 80, 0.707),
            ("peak", 110, 1.2, 5.0),
            ("peak", 450, 0.9, -4.0),
            ("peak", 2600, 1.3, 5.0),
            ("lowpass", 5000, 0.707),
            ("lowpass", 5000, 0.707),
        ],
    ),
    "acoustic": (
        None,
        [
            ("highpass", 60, 0.707),
            ("peak", 98, 8.0, 8.0),
            ("peak", 205, 6.0, 6.0),
            ("peak", 390, 4.0, 4.0),
            ("peak", 1200, 1.0, -3.0),
            ("lowpass", 9000, 0.707),
        ],
    ),
}

PRE_DIST_HP = [("highpass", 120, 0.707)]  # tightens the low end before the clipper (as a real amp's input does)


def _f0_curve(n: Note, base_midi: float, ts: np.ndarray) -> np.ndarray:
    semis = np.full_like(ts, base_midi + n.fret)
    if n.slide:
        s0, glide, target = n.slide
        ramp = np.clip((ts - s0) / max(glide, 1e-3), 0, 1)
        semis = semis + (target - n.fret) * ramp
    if n.bend:
        b0, rise, amount = n.bend
        up = 0.5 - 0.5 * np.cos(np.pi * np.clip((ts - b0) / rise, 0, 1))
        if n.release_bend is not None:
            down = 0.5 - 0.5 * np.cos(np.pi * np.clip((ts - n.release_bend) / rise, 0, 1))
            up = up - down
        semis = semis + amount * up
    if n.vibrato:
        v0, rate, depth = n.vibrato
        on = np.clip((ts - v0) / 0.15, 0, 1)
        semis = semis + depth * on * np.sin(2 * np.pi * rate * np.maximum(ts - v0, 0))
    return midi_hz(semis)


def render_note(n: Note, tuning: list[float], sr: int, rng: np.random.Generator, length: int) -> tuple[int, np.ndarray]:
    """Return (start sample, samples) for one note on its string."""
    base = float(tuning[n.string])
    f_open = float(midi_hz(base))
    # tension drops with the tuning (B ~ 1/T ~ 1/f_open^2); a fretted string is shorter (B ~ 1/L^2).
    B = B_STD[n.string] * (midi_hz(STD_MIDI[n.string]) / f_open) ** 2 * 2.0 ** (2 * n.fret / 12)
    start = int(round(n.t * sr))
    ring = n.dur if n.dur is not None else (length - start) / sr
    rel_tail = 0.06
    nsamp = min(length - start, int((ring + rel_tail) * sr))
    if nsamp <= 0:
        return start, np.zeros(0, np.float32)
    ts = np.arange(nsamp) / sr
    f0 = _f0_curve(n, base, ts)
    phi = 2 * np.pi * np.cumsum(f0) / sr  # fundamental phase

    f0_nom = float(midi_hz(base + n.fret))
    fmax = 9000.0 if not n.mute else 5000.0
    nmax = int(fmax / f0_nom)
    k = np.arange(1, max(nmax, 1) + 1, dtype=float)
    stretch = k * np.sqrt(1 + B * k**2)
    fk = f0_nom * stretch
    keep = fk < min(fmax, 0.45 * sr)
    k, stretch, fk = k[keep], stretch[keep], fk[keep]

    beta = 0.13  # pick position, fraction of the string from the bridge
    gamma = 0.09  # bridge pickup position
    amp = np.abs(np.sin(np.pi * k * beta)) * (0.35 + np.abs(np.sin(np.pi * k * gamma))) / k**1.1
    fc = (900 + 700 * n.vel) if n.mute else (1500 + 4500 * n.vel)
    amp = amp / np.sqrt(1 + (fk / fc) ** 4)
    if n.mute:
        b1, b3 = 14.0, 1.5e-6
    else:
        b1, b3 = 0.7, 1.3e-7
    sigma = b1 + b3 * fk**2
    phase0 = np.pi / 2 + rng.normal(0, 0.35, size=len(k))

    out = np.zeros(nsamp, np.float64)
    chunk = 4096
    for s in range(0, nsamp, chunk):
        e = min(nsamp, s + chunk)
        tt = ts[s:e, None]
        out[s:e] = np.sum(amp * np.exp(-sigma * tt) * np.sin(phi[s:e, None] * stretch + phase0), axis=1)

    env = np.ones(nsamp)
    a = int(0.0008 * sr)
    env[:a] = np.linspace(0, 1, a)
    if n.dur is not None:
        r0 = int(n.dur * sr)
        if r0 < nsamp:
            env[r0:] = np.exp(-(np.arange(nsamp - r0) / sr) / 0.012)
    out *= env
    # pick noise: a short broadband click that does not depend on the string's pitch
    pk = int(0.006 * sr)
    noise = rng.normal(0, 1, pk) * np.exp(-np.arange(pk) / (0.0015 * sr))
    noise = apply_chain(noise, [("highpass", 1800, 0.707), ("lowpass", 6000, 0.707)], sr)
    m = min(pk, nsamp)
    out[:m] += 0.25 * noise[:m]
    gain = n.vel**1.5 * (0.5 if n.mute else 1.0)
    return start, (gain * out).astype(np.float32)


def render(notes: list[Note], tuning: list[float], length_s: float, voice: str, seed: int, sr: int = SR) -> np.ndarray:
    """Render a riff in a tuning through a fixed amp/cab or body. Same seed -> same performance."""
    length = int(length_s * sr)
    notes = sorted(notes, key=lambda n: n.t)
    # A string sounds one note at a time: a new note on a string ends the one before it.
    fixed = []
    for i, n in enumerate(notes):
        nxt = next((m for m in notes[i + 1 :] if m.string == n.string), None)
        if nxt is not None:
            gap = nxt.t - n.t
            if n.dur is None or n.dur > gap:
                n = Note(**{**n.__dict__, "dur": max(gap - 0.005, 0.01)})
        fixed.append(n)
    mix = np.zeros(length, np.float64)
    for i, n in enumerate(fixed):
        rng = np.random.default_rng([seed, i])  # per-note randomness, identical across tunings
        s, y = render_note(n, tuning, sr, rng, length)
        mix[s : s + len(y)] += y
    pre, chain = VOICES[voice]
    if voice in ("dist", "od"):
        x = apply_chain(mix, PRE_DIST_HP, sr)
        x = np.tanh(pre * 0.25 * x)
    elif pre is not None:
        x = np.tanh(pre * 0.25 * mix) / (pre * 0.25)
    else:
        x = mix * 0.25
    return apply_chain(x, chain, sr)
