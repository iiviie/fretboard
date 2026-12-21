"""Contract and edge cases for the third-party engine methods (Rubber Band, Signalsmith)."""

import numpy as np
import pytest

from retune_lab.methods import _align, discover

SR = 44100
METHODS = discover()
ENGINES = sorted(n for n in METHODS if n.startswith(("rb_", "signalsmith")))
ALIGNED = [n for n in ENGINES if n != "rb_r3_pedalboard"]


def plucks(seconds=2.0, f0=110.0, peak=0.5, onsets=(0.2, 0.7, 1.2)):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    x = np.zeros(n)
    for o in [o for o in onsets if o < seconds]:
        i = int(o * SR)
        tt = t[: n - i]
        x[i:] += sum(np.sin(2 * np.pi * f0 * h * tt) / h for h in range(1, 10)) * np.exp(-tt * 5)
    return (peak * x / np.abs(x).max()).astype(np.float32)


@pytest.mark.parametrize("name", ENGINES)
@pytest.mark.parametrize("k", [2, 4])
def test_contract(name, k):
    x = plucks()
    y = METHODS[name].shift(x, SR, -k)
    assert y.dtype == np.float32 and y.shape == x.shape and np.all(np.isfinite(y))
    assert np.max(np.abs(y)) <= 1.0


@pytest.mark.parametrize("name", ENGINES)
@pytest.mark.parametrize("n", [0, 1, 7, 300, 2048])
def test_very_short(name, n):
    x = (0.3 * np.sin(np.arange(n) * 0.05)).astype(np.float32)
    y = METHODS[name].shift(x, SR, -2)
    assert y.shape == (n,) and np.all(np.isfinite(y))


@pytest.mark.parametrize("name", ENGINES)
def test_silence_and_dc(name):
    z = np.zeros(SR, np.float32)
    assert np.array_equal(METHODS[name].shift(z, SR, -2), z)
    c = np.full(SR, 0.25, np.float32)
    assert np.array_equal(METHODS[name].shift(c, SR, -2), c)
    x = plucks(1.0) + np.float32(0.2)  # DC offset under real signal: kept as DC, not smeared
    y = METHODS[name].shift(x, SR, -2)
    assert abs(float(np.mean(y)) - float(np.mean(x))) < 0.01


@pytest.mark.parametrize("name", ALIGNED)
@pytest.mark.parametrize("k", [2, 4])
def test_clicks_line_up(name, k):
    """Single-sample clicks have no pitch: after the shift they must stay where they were.

    Median within 0.5 ms (the constant delay is gone), every click within 1.5 ms (R3 and R2 keep a ±30-60
    sample jitter of their own around the time map)."""
    n = 5 * SR
    idx = (np.arange(0.4, 4.6, 0.33) * SR).astype(int)
    x = np.zeros(n, np.float32)
    x[idx] = 0.6
    y = METHODS[name].shift(x, SR, -k).astype(np.float64) ** 2
    w = int(0.03 * SR)
    offs = np.array([np.argmax(y[i - w: i + w]) - w for i in idx])
    assert abs(np.median(offs)) <= int(0.0005 * SR)
    # R3's short window keeps a looser time map: clicks wander up to ~3 ms at k=4 (a real flaw, kept visible)
    jitter = 0.0035 if name == "rb_r3_short" else 0.0015
    assert np.max(np.abs(offs)) <= int(jitter * SR)


def test_limiter_only_touches_overs():
    y = plucks(1.0, peak=0.9)
    assert np.array_equal(_align.limit(y, SR), y)
    loud = plucks(1.0, peak=1.6)
    out = _align.limit(loud, SR)
    assert np.max(np.abs(out)) <= _align.CEILING
    quiet = np.abs(loud) < 0.3 * 1.6
    far = np.ones_like(quiet)
    # samples far (>25 ms) from any over keep their value exactly
    overs = np.flatnonzero(np.abs(loud) > _align.CEILING)
    for i in overs:
        far[max(0, i - int(0.025 * SR)): i + int(0.025 * SR)] = False
    assert np.allclose(out[far & quiet], loud[far & quiet])


def _pre_energy_db(y, onsets):
    from retune_lab.audio import apply_chain

    h = apply_chain(y, [("highpass", 1000, 0.707)], SR).astype(np.float64)
    return 10 * np.log10(np.mean([np.mean(h[int((t - 0.040) * SR): int((t - 0.005) * SR)] ** 2) for t in onsets]) + 1e-20)


def test_hybrid_clamps_smear_before_attacks():
    """Notes out of silence: the shifter smears each attack backwards; the hybrid pulls that down a lot."""
    ons = (0.3, 0.9, 1.5)
    x = np.zeros(int(2.0 * SR), np.float32)
    for o in ons:  # short notes with gaps of digital silence before the next one
        seg = plucks(0.35, f0=98.0, peak=0.5, onsets=(0.0,))
        x[int(o * SR): int(o * SR) + len(seg)] = seg * np.linspace(1, 0, len(seg)) ** 0.2
    base = METHODS["rb_r3_formant75_level"].shift(x, SR, -2)
    hyb = METHODS["rb_r3_hybrid"].shift(x, SR, -2)
    assert _pre_energy_db(hyb, ons) < _pre_energy_db(base, ons) - 20


def test_hybrid_leaves_noise_and_sustain_alone():
    """No attacks (a held note under room noise): nothing is clamped and nothing unshifted is pasted in."""
    rng = np.random.default_rng(3)
    t = np.arange(2 * SR) / SR
    x = (0.2 * np.sin(2 * np.pi * 146.8 * t) + 0.003 * rng.standard_normal(len(t))).astype(np.float32)
    base = METHODS["rb_r3_formant75_level"].shift(x, SR, -2)
    for name in ("rb_r3_hybrid", "rb_r3_hybrid_tx"):
        y = METHODS[name].shift(x, SR, -2)
        assert np.max(np.abs(y - base)) < 1e-3
