"""
Notes into sound: sampled instruments out of a SoundFont, and an amplifier for the guitars that need one.

A distorted power chord is not two distorted notes: the amplifier bends their sum, and what comes out has notes nobody plays (for E5 an E
an octave lower, and a faint G#: the very third a listener then believes in). So distorted guitars are clean samples, a whole part added up,
then driven, then sent through a loudspeaker's curve. The bank's own "distortion guitar" is not used for them.

SoundFonts (free to use, see README.md): GeneralUser GS 2.0.3, MuseScore General. Nothing of them is in this repository.
"""
import os
import subprocess
import sys

import numpy as np
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

SR = 44100
BANKS = {}
# Sampled guitars whose power chords hold no more of a major third than a real electric guitar's plain signal does. Same notes, 21 clips of
# EGDB, share of the energy between 70 and 2100 Hz on the major third above the root: a real one 1.3 %, these 0.9 to 2.8 %, the banks'
# "clean guitar" 7 to 8 % (its fifth partial is that loud): that one would make the exam harder than music is, and isn't used.
ELECTRIC = {'GeneralUser-GS.sf2': (25, 26, 24), 'MuseScore_General.sf2': (25, 24)}


class Bank:
    """One SoundFont, loaded once a process."""
    def __init__(self, path):
        import tinysoundfont
        self.electric = ELECTRIC.get(os.path.basename(path), (25,))
        self.synth = tinysoundfont.Synth(gain=-6, samplerate=SR)
        self.id = self.synth.sfload(path)

    def has(self, bank, program):
        try:
            return bool(self.synth.sfpreset_name(self.id, bank, program))
        except Exception:
            return False

    def play(self, notes, secs, program, drums=False, cents=0.0):
        """[(from, to, pitch, loudness 1-127)] as one track."""
        s = self.synth
        s.sounds_off()
        bank = 128 if drums else 0
        if not self.has(bank, program):
            program = 0 if drums else {28: 27, 29: 27, 30: 27}.get(program, program - program % 8)
        s.program_select(0, self.id, bank, program)
        s.set_tuning(0, 0.0 if drums else cents / 100)
        n = int(secs * SR)
        at = []
        for a, b, m, v in notes:
            i, j = int(max(0, a) * SR), int(max(0, b) * SR)
            if i < n and 0 <= m < 128:
                at.append((i, 1, m, max(1, min(127, int(v)))))
                at.append((max(i + 1, j), 0, m, 0))
        at.sort()
        out, now, down = np.zeros(n, np.float32), 0, {}
        for i, on, m, v in at:
            i = min(i, n)
            if i > now:
                out[now:i] = np.frombuffer(s.generate(i - now), np.float32).reshape(-1, 2).mean(1)
                now = i
            if on:
                down[m] = down.get(m, 0) + 1
                s.noteon(0, m, v)
            else:
                down[m] = down.get(m, 1) - 1
                if down[m] <= 0:
                    s.noteoff(0, m)
        if now < n:
            out[now:] = np.frombuffer(s.generate(n - now), np.float32).reshape(-1, 2).mean(1)
        s.sounds_off()
        return out.astype(float)


def bank(path):
    if path not in BANKS:
        BANKS[path] = Bank(path)
    return BANKS[path]


def bell(f, gain, q, sr):
    """A peak or a dip of `gain` dB at f."""
    a, w = 10 ** (gain / 40), 2 * np.pi * f / sr
    al = np.sin(w) / (2 * q)
    b = np.array([1 + al * a, -2 * np.cos(w), 1 - al * a, 1 + al / a, -2 * np.cos(w), 1 - al / a])
    return (b / b[3])[None]


def amplifier(x, r, drive, tight=None):
    """drive: 4 crunches, 12 is a loud rock amplifier, 40 and more is metal. Its settings are drawn from r."""
    top = np.quantile(np.abs(x), 0.999) + 1e-9
    up = 4
    y = resample_poly(x / top, up, 1)
    sr = SR * up
    y = sosfilt(butter(2, tight or r.uniform(80, 170), 'highpass', fs=sr, output='sos'), y)
    y = sosfilt(bell(r.uniform(600, 1100), r.uniform(2, 7), 0.6, sr), y)
    lean = r.uniform(0.0, 0.25)
    y = np.tanh(drive ** 0.6 * y + lean) - np.tanh(lean)
    y = sosfilt(butter(1, 40, 'highpass', fs=sr, output='sos'), sosfilt(butter(1, r.uniform(5000, 9000), fs=sr, output='sos'), y))
    y = np.tanh(drive ** 0.6 * 1.6 * y)
    # The loudspeaker: a bump low down, a scoop, a bite, and nothing much above five thousand.
    for f, g, q in ((r.uniform(95, 130), r.uniform(1, 5), 1.1), (r.uniform(350, 550), -r.uniform(1, 7), 0.8), (r.uniform(2200, 3300), r.uniform(3, 8), 1.0)):
        y = sosfilt(bell(f, g, q, sr), y)
    y = sosfilt(butter(4, r.uniform(4200, 5600), fs=sr, output='sos'), sosfilt(butter(2, 75, 'highpass', fs=sr, output='sos'), y))
    return resample_poly(y, 1, up)[:len(x)]


def loudness(x):
    on = np.abs(x) > 1e-4
    return float(np.sqrt((x[on] ** 2).mean())) if on.any() else 0.0


def desk(tracks, r, secs, levels):
    """Levels a few dB either way, one room for all, a limiter. → the recording."""
    n = int(secs * SR)
    room = r.normal(size=int(0.9 * SR)) * np.exp(-np.arange(int(0.9 * SR)) / SR * r.uniform(5, 10))
    room = sosfilt(butter(1, [250, 5000], 'bandpass', fs=SR, output='sos'), room)
    room /= np.sqrt((room ** 2).sum())
    wet = float(r.uniform(0.03, 0.2))
    mix = r.normal(0, 0.0005, n)
    for k, x in tracks:
        x = np.pad(x, (0, max(0, n - len(x))))[:n]
        loud = loudness(x)
        if not loud:
            continue
        x = x / loud * levels[k] * 10 ** (r.uniform(-3, 3) / 20)
        mix += x if k in ('bass',) else x + wet * fftconvolve(x, room)[:n]
    top = np.quantile(np.abs(mix), 0.9995)
    return np.tanh(mix / top * float(r.uniform(0.85, 1.5))) * 0.95


def write(path, x, rate='160k'):
    """As the app keeps its recordings: AAC."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    part = path[:-4] + '.part.m4a'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'aac', '-b:a', rate, part], input=np.asarray(x, np.float32).tobytes(), check=True)
    os.replace(part, path)
