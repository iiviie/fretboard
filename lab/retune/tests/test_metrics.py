"""Every metric on hand-made cases where the right answer is known."""

import numpy as np
import pytest

from retune_lab import metrics as M
from retune_lab.audio import SR, apply_chain

RNG = np.random.default_rng(0)
ONSETS = [0.3, 0.8, 1.3, 1.55, 2.1, 2.6]
MIDIS = [45, 52, 48, 50, 43, 47]


def notes_signal(cents: float = 0.0, delay: float = 0.0, length: float = 3.2, partials: int = 60) -> np.ndarray:
    """Plucked harmonic notes (exponential decay) at MIDIS shifted by `cents`, onsets at ONSETS + delay."""
    x = np.zeros(int(length * SR))
    for t0, m in zip(ONSETS, MIDIS):
        f0 = 440 * 2 ** ((m - 69) / 12) * 2 ** (cents / 1200)
        s = int((t0 + delay) * SR)
        n = int(0.45 * SR)
        t = np.arange(n) / SR
        y = sum(np.sin(2 * np.pi * f0 * h * t + h) * np.exp(-t * (3 + 0.3 * h)) / h for h in range(1, partials + 1))
        y *= np.minimum(1, (n - np.arange(n)) / (0.05 * SR))  # 50 ms release, no click at the end
        x[s : s + n] += y[: len(x) - s]
    return (0.3 * x / np.abs(x).max()).astype(np.float32)


def notes_list(delay: float = 0.0):
    ends = ONSETS[1:] + [ONSETS[-1] + 0.45]
    return [{"onset": t + delay, "offset": min(e, t + 0.45) + delay, "midi": m} for t, e, m in zip(ONSETS, ends, MIDIS)]


BODY = [("peak", 200, 4.0, 9.0), ("peak", 900, 2.0, 6.0), ("peak", 2500, 2.0, -6.0)]
OTHER_BODY = [("peak", 300, 4.0, -9.0), ("peak", 1500, 2.0, 8.0), ("lowpass", 3000, 0.7)]


@pytest.mark.parametrize("cents", [-400, -200, -150, 0, 100])
def test_pitch_offset_exact_shift(cents):
    assert M.pitch_offset_cents(notes_signal(cents), notes_signal(0), expected=cents) == pytest.approx(cents, abs=6)


def test_pitch_offset_ignores_fixed_filter_and_shared_noise():
    """A fixed body/room comb and identical noise in both must not pull the estimate toward 0."""
    noise = 0.01 * RNG.normal(size=int(3.2 * SR)).astype(np.float32)
    comb = lambda x: x + 0.5 * np.concatenate([np.zeros(int(0.004 * SR)), x[: -int(0.004 * SR)]])
    a = comb(apply_chain(notes_signal(-200), BODY)) + noise
    b = comb(apply_chain(notes_signal(0), BODY)) + noise
    assert M.pitch_offset_cents(a, b, expected=-200) == pytest.approx(-200, abs=8)


def test_pitch_offset_identity_is_zero():
    x = notes_signal(0)
    assert abs(M.pitch_offset_cents(x, x, expected=-200)) < 1


def test_mrstft_and_logmel_order():
    ref = notes_signal(0)
    same = M.mrstft_db(ref, ref)
    noisy = M.mrstft_db(ref + 0.0003 * RNG.normal(size=len(ref)).astype(np.float32), ref)
    shifted = M.mrstft_db(notes_signal(-100), ref)
    assert same == 0
    assert 0 < noisy < shifted
    assert M.logmel_db(ref, ref) == 0
    assert M.logmel_db(ref * 0.5, ref) == pytest.approx(6.02, abs=0.3)  # -6 dB everywhere
    assert M.logmel_db(notes_signal(-100), ref) > M.logmel_db(ref * 0.9, ref)


def test_envelope_tracks_body_not_pitch():
    """Same body, shifted notes: closer than the same notes through a different body."""
    ref = apply_chain(notes_signal(-200), BODY)
    shifted_same_body = apply_chain(notes_signal(0), BODY)
    same_notes_other_body = apply_chain(notes_signal(-200), OTHER_BODY)
    d_body = M.envelope_db(same_notes_other_body, ref)
    d_shift = M.envelope_db(shifted_same_body, ref)
    assert M.envelope_db(ref, ref) == 0
    assert d_shift < d_body


def test_per_note_pitch():
    notes = notes_list()
    ref = M.note_medians(M.pyin_track(notes_signal(0)), notes)
    exact = M.note_errors(M.note_medians(M.pyin_track(notes_signal(-200)), notes), ref, ref_shift_semitones=-2)
    off = M.note_errors(M.note_medians(M.pyin_track(notes_signal(-150)), notes), ref, ref_shift_semitones=-2)
    assert exact["note_cents"] < 8
    assert exact["note_within25"] == 1.0
    assert off["note_cents"] == pytest.approx(50, abs=10)
    assert off["note_within25"] == 0.0


def test_onset_corr_and_timing():
    ref = notes_signal(0)
    late = notes_signal(0, delay=0.03)
    assert M.onset_corr(ref, ref) == pytest.approx(1.0)
    assert M.onset_corr(late, ref) < 0.6
    on = M.detect_onsets(ref)
    assert len(on) == len(ONSETS)
    assert M.onset_timing(ref, on)["onset_ms"] < 1
    t = M.onset_timing(late, on)
    assert t["onset_ms"] == pytest.approx(30, abs=7)
    assert t["onset_miss"] == 0


def test_preecho():
    ref = notes_signal(0)
    on = np.array(ONSETS)
    smeared = ref.copy()
    for t in ONSETS:  # a phase-vocoder-like smear: some of the attack leaks 30 ms early
        s = int(t * SR)
        smeared[s - int(0.03 * SR) : s] += 0.25 * ref[s : s + int(0.03 * SR)][::-1]
    assert M.preecho_db(ref, ref, on)["preecho_db"] == 0
    assert M.preecho_db(smeared, ref, on)["preecho_db"] > 10
    # Inaudible residue (-80 dB re the attack) before attacks that are digital silence in the reference is
    # not pre-echo: both sides sit on the -60 dB floor.
    residue = ref.copy()
    for t in ONSETS:
        s = int(t * SR)
        residue[s - int(0.03 * SR) : s] += 1e-4 * ref[s : s + int(0.03 * SR)][::-1]
    assert M.preecho_db(residue, ref, on)["preecho_db"] < 3


def test_lufs():
    x = notes_signal(0)
    assert M.lufs(x * 0.5) - M.lufs(x) == pytest.approx(-6.02, abs=0.1)


def test_visqol_orders_degradation():
    ref = notes_signal(0)
    same = M.visqol(ref, ref)
    noisy = M.visqol(ref + 0.02 * RNG.normal(size=len(ref)).astype(np.float32), ref)
    assert same > 4.0
    assert noisy < same - 0.5
