"""Contract of the per-string methods and the `shift --strings` CLI."""

import json

import numpy as np
import pytest
import soundfile as sf

from retune_lab import shift
from retune_lab.strings import default_name, discover
from retune_lab.strings._common import note_midi, render, stft, mask_fft

SR = 44100
METHODS = discover()


def plucks(seconds=1.5, f0s=(82.4, 220.0), onsets=(0.1, 0.6)):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    x = np.zeros(n)
    for f0, o in zip(f0s, onsets):
        i = int(o * SR)
        tt = t[: n - i]
        x[i:] += sum(np.sin(2 * np.pi * f0 * h * tt) / h for h in range(1, 12)) * np.exp(-tt * 3)
    return (0.5 * x / np.abs(x).max()).astype(np.float32)


def test_note_names():
    assert [note_midi(n) for n in ("E2", "A2", "D3", "G3", "B3", "E4")] == [40, 45, 50, 55, 59, 64]
    assert note_midi("C#2") == 37 and note_midi("Bb3") == 58 and note_midi("Db2") == 37 and note_midi("38") == 38
    with pytest.raises(ValueError):
        note_midi("H2")


def test_default_is_listed_first():
    names = [m["name"] for m in shift.listing_strings()]
    assert names[0] == default_name() and default_name() in METHODS


def test_zero_masks_recombine_exactly():
    x = plucks()
    n_fft, hop = mask_fft(SR)
    X = stft(x, n_fft, hop)
    rng = np.random.default_rng(0)
    m = rng.random((6,) + X.shape)
    m /= m.sum(axis=0, keepdims=True) * 1.3
    y = render(x, SR, X, m, [0] * 6, hop)
    assert np.max(np.abs(y - x)) < 1e-4


@pytest.mark.parametrize("name", sorted(n for n, m in METHODS.items() if not getattr(m, "NEEDS", None)))
def test_contract(name):
    x = plucks()
    y = METHODS[name].shift_strings(x, SR, [40, 45, 50, 55, 59, 64], [-2, 0, 0, 0, 0, 0])
    assert y.dtype == np.float32 and y.shape == x.shape and np.all(np.isfinite(y))


def test_string_pitch_metric():
    from retune_lab.metrics import string_pitch, string_reference

    notes = [{"onset": 0.1, "offset": 1.4, "midi": 40, "string": 0}, {"onset": 0.6, "offset": 1.4, "midi": 57, "string": 2}]
    offs = [-2, 0, 0, 0, 0, 0]
    x = plucks(f0s=(82.41, 220.0))
    gt = plucks(f0s=(73.42, 220.0))
    ref = string_reference(x, gt, notes, offs)
    assert ref["str_scoreable"] == [True, True]
    assert string_pitch(gt, notes, offs, ref)["string_ok"] == 1.0
    none = string_pitch(x, notes, offs, ref)
    assert none["string_land_moved"] == 0.0 and none["string_land_still"] == 1.0
    wrong = string_pitch(plucks(f0s=(73.42, 196.0)), notes, offs, ref)  # both moved: the still note is wrong
    assert wrong["string_land_moved"] == 1.0 and wrong["string_land_still"] == 0.0


def test_cli(tmp_path, capsys):
    x = plucks()
    src, dst = tmp_path / "in.wav", tmp_path / "out.wav"
    sf.write(src, np.stack([x, x * 0.5], 1), 48000, subtype="PCM_16")
    assert shift.main(["--list-strings"]) == 0
    assert json.loads(capsys.readouterr().out)[0]["name"] == default_name()
    assert shift.main(["--strings=-2,0,0,0,0,0", "--open=E2,A2,D3,G3,B3,E4", str(src), str(dst)]) == 0
    i, o = sf.info(src), sf.info(dst)
    assert (o.samplerate, o.channels, o.frames, o.subtype) == (i.samplerate, i.channels, i.frames, i.subtype)
    # the space form and equal offsets (the uniform path)
    assert shift.main(["--strings", "-1,-1,-1,-1,-1,-1", "--open", "E2,A2,D3,G3,B3,E4", str(src), str(dst)]) == 0
    assert sf.info(dst).frames == i.frames
    with pytest.raises(SystemExit):
        shift.main(["--strings=-2,0,0", "--open=E2,A2,D3,G3,B3,E4", str(src), str(dst)])
