"""
What nobody should be shown chords for: speech, drums, noise, and a tune by itself. FOLDER/SIDE/odd.json and FOLDER/SIDE/odd/NAME.m4a.

    python odd2.py FOLDER open|sealed MUSDB_FOLDER GUITARSET_ZIP      MANY of each kind: 6 open, 14 sealed

speech  macOS's own voices reading made-up sentences: plain, two at once, in a hall, through a telephone, over traffic
drums   MUSDB18-HQ's drum stems (songs the first judge did not use), and our own drummer
noise   rain, wind, a crowd made of speech, the mains' hum, a motor, a train
tune    one line and nothing else: a singer (MUSDB18-HQ, and a made one), a guitar's solo (GuitarSet), a flute, a violin, a saxophone, a driven
        guitar, a bass. It has notes, but nobody plays a chord
None of it leaves this machine.
"""
import hashlib
import io
import json
import os
import subprocess
import sys
import zipfile

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]
import band  # noqa: E402
import songs as W  # noqa: E402
from split2 import side_of  # noqa: E402

SR, LONG = band.SR, 45
VOICES = ('Alex', 'Samantha', 'Daniel', 'Karen', 'Moira', 'Rishi', 'Tessa', 'Fred', 'Kathy', 'Ralph', 'Albert', 'Junior')
SAID = (
    'The shop opens at eight, but the bread is ready at seven. If you knock on the side door, somebody will sell you a loaf through the window. ',
    'A map is a promise that the road is still there. We walked for an hour before we found that the bridge had been taken away in spring. ',
    'You can tell the age of the wall by the size of the stones. The big ones are old. The small ones were put in by people in a hurry. ',
    'Welcome back. In the second part we look at how to sharpen a kitchen knife, slowly, with water, and without cutting the table in half. ',
    'My uncle kept bees on the roof of a bank. Nobody inside knew until the summer when they all decided to move into the lift. ',
    'The first rule of painting a door is to take it off. The second rule is to remember which way round it was. Most people learn the second rule first. ',
    'We were four in the boat, and three of us could swim. The fourth was the captain, and he told us so only when the water came in. ',
    'If the light on the front is green, leave it alone. If it is red, turn it off, count to ten, and turn it on. If it is both, call me. ',
)
USED = ("Little Chicago's Finest - My Own", 'The Long Wait - Dark Horses', 'Forkupines - Semantics', 'AM Contra - Heart Peripheral', 'BKS - Too Much', 'Cristina Vane - So Easy')
SOLOS_USED = ('00_Rock1-130-A', '02_Funk1-97-C', '04_SS3-98-C', '01_BN2-131-B', '03_Rock2-85-F', '05_Jazz2-110-Bb', '00_SS3-84-Bb')


def speak(voice, words, rate, seconds=LONG):
    tmp = f'{os.environ.get("TMPDIR", "/tmp").rstrip("/")}/exam2-{os.getpid()}.aiff'
    subprocess.run(['say', '-v', voice, '-r', str(rate), '-o', tmp, words], check=True)
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', tmp, '-t', str(seconds), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    os.remove(tmp)
    x = np.frombuffer(raw, np.float32).astype(float)
    return np.pad(x, (0, max(0, seconds * SR - len(x))))


def coloured_noise(r, n, slope, lo, hi):
    f = np.fft.rfftfreq(n, 1 / SR)
    x = np.fft.irfft(np.fft.rfft(r.normal(size=n)) / np.maximum(f, 20) ** slope, n)
    x = sosfilt(butter(2, [lo, hi], 'bandpass', fs=SR, output='sos'), x)
    return x / x.std()


def slow(r, n, seconds, deep):
    k = int(n / SR / seconds) + 3
    return 1 + deep * np.interp(np.arange(n), np.linspace(0, n, k), r.uniform(-1, 1, k))


def speech(r, i, folder):
    have = [v for v in VOICES if v in voices()]
    text = ''.join(SAID[(i * 3 + j) % len(SAID)] for j in r.permutation(len(SAID)))
    x = speak(have[int(r.integers(len(have)))], text, int(r.integers(140, 215)))
    way = i % 5
    if way == 1:
        x = x + .7 * speak(have[int(r.integers(len(have)))], text[::1][200:], int(r.integers(140, 215)))
    if way == 2:
        room = r.normal(size=2 * SR) * np.exp(-np.arange(2 * SR) / SR * 3)
        x = x + 1.5 * fftconvolve(x, room / np.sqrt((room ** 2).sum()))[:len(x)]
    if way == 3:
        x = np.tanh(4 * sosfilt(butter(4, [300, 3400], 'bandpass', fs=SR, output='sos'), x) / (np.abs(x).max() + 1e-9))
    if way == 4:
        x = x / (x.std() + 1e-9) + .35 * coloured_noise(r, len(x), 1, 40, 4000) * slow(r, len(x), 4, .7)
    return x, ('plain', 'two at once', 'a hall', 'a telephone', 'over traffic')[way]


_v = None


def voices():
    global _v
    if _v is None:
        _v = {l.split('  ')[0].strip() for l in subprocess.run(['say', '-v', '?'], capture_output=True, text=True).stdout.splitlines()}
    return _v


def stem(musdb, r, part, side):
    """45 seconds in which the part is there, from a song drawn by r. A third of the songs is open, the others sealed."""
    import soundfile as sf
    tracks = sorted((t for t in os.listdir(musdb) if t not in USED and os.path.exists(f'{musdb}/{t}/{part}.wav')), key=lambda t: hashlib.sha256(t.encode()).hexdigest())
    k = max(1, len(tracks) // 3)
    tracks = tracks[:k] if side == 'open' else tracks[k:]
    for _ in range(40):
        t = tracks[int(r.integers(len(tracks)))]
        n = sf.info(f'{musdb}/{t}/{part}.wav').frames
        a = int(r.integers(0, max(1, n - LONG * SR)))
        x = sf.read(f'{musdb}/{t}/{part}.wav', start=a, frames=LONG * SR)[0].mean(1)
        e = np.sqrt((x[:len(x) // SR * SR].reshape(-1, SR) ** 2).mean(1))  # second by second
        if (e > .1 * (np.quantile(np.abs(x), .999) + 1e-9)).mean() > .6 and np.abs(x).max() > .02:
            return x, f'{part} of {t}'
    raise RuntimeError('no such stem')


def drums(r, i, musdb, side):
    if i % 3:
        return stem(musdb, r, 'drums', side)
    song = W.compose(r, ('power', 'riff', 'strum')[i // 3 % 3])
    beat = 60 / song['bpm']
    x = None
    while x is None:
        x = W.drummer(r, song, lambda b: b * beat)
    k = int(r.integers(2))
    return band.bank(f'{W.SOUNDS}/{W.BANKS[k]}').play(x, LONG, int(r.choice([0, 8, 16, 40])), drums=True), 'our drummer'


def noise(r, i, _):
    n = LONG * SR
    t = np.arange(n) / SR
    way = i % 6
    if way == 0:
        x = coloured_noise(r, n, .2, 400, 12000) * slow(r, n, 6, .3) + (r.random(n) > .9996) * r.normal(size=n) * 25
    elif way == 1:
        x = coloured_noise(r, n, 1, 60, 900) * slow(r, n, 3, .8)
    elif way == 2:
        have = [v for v in VOICES if v in voices()]
        x = sum(np.roll(speak(have[int(r.integers(len(have)))], ''.join(SAID[int(j)] for j in r.permutation(len(SAID))), int(r.integers(150, 215))), int(r.integers(n))) for _ in range(9))
    elif way == 3:
        f = float(r.choice([50, 60]))
        x = sum(a * np.sin(2 * np.pi * f * k * t + r.uniform(0, 6)) for k, a in ((1, 1), (2, .6), (3, .4), (4, .2), (5, .25), (7, .1))) + .1 * coloured_noise(r, n, 0, 100, 8000)
    elif way == 4:
        f = r.uniform(38, 75) * slow(r, n, 7, .06)
        p = 2 * np.pi * np.cumsum(f) / SR
        x = sum(np.sin(k * p + r.uniform(0, 6)) / k ** .8 for k in range(1, 24)) + 2 * coloured_noise(r, n, .5, 80, 3000)
    else:
        x = coloured_noise(r, n, .8, 50, 2500) * (1 + .8 * (np.sin(2 * np.pi * t / .62) > .8) + .6 * (np.sin(2 * np.pi * (t / .62 + .2)) > .85))
    return x, ('rain', 'wind', 'a crowd', "the mains' hum", 'a motor', 'a train')[way]


def tune(r, i, musdb, solos, side):
    way = i % 7
    if way in (0, 1):
        return stem(musdb, r, 'vocals', side)
    if way in (2, 3):
        import soundfile as sf
        z = zipfile.ZipFile(solos)
        all_ = sorted(n for n in z.namelist() if n.endswith('_solo_mic.wav') and not any(u in n for u in SOLOS_USED) and side_of(n) == side)
        n = all_[int(r.integers(len(all_)))]
        x, sr = sf.read(io.BytesIO(z.read(n)))
        return x[:LONG * sr], 'guitar solo ' + n
    song = W.compose(r, ('strum', 'pick', 'riff')[int(r.integers(3))])
    beat = 60 / song['bpm']
    for s in song['sections']:
        s['part'] = 'verse'
    line = [(t, d, m) for t, d, m in W.sing(r, song, lambda b: b * beat) if t + d < LONG]
    if way == 4:
        return W.sung(r, line, LONG + 1, song['cents'])[:LONG * SR], 'a made voice'
    B = band.bank(f'{W.SOUNDS}/{W.BANKS[int(r.integers(2))]}')
    if way == 5:
        g = int(r.choice([73, 40, 65, 71, 56, 78]))
        return B.play([(t, t + d, m + 5, 95) for t, d, m in line], LONG, g, cents=song['cents']), f'programme {g}'
    if r.random() < .5:
        return band.amplifier(B.play([(t, t + d, m, 100) for t, d, m in line], LONG, 25), r, 25), 'a driven guitar'
    return B.play([(t, t + d, m - 24, 105) for t, d, m in line], LONG, 33), 'a bass'


def main(folder, side, musdb, solos):
    out, many = {}, {'open': 6, 'sealed': 14}[side]
    salt = W.salt_of(folder, side)
    kept = json.load(open(f'{folder}/{side}/odd.json')) if os.path.exists(f'{folder}/{side}/odd.json') else {}
    for kind, f in (('speech', lambda r, i: speech(r, i, None)), ('drums', lambda r, i: drums(r, i, musdb, side)), ('noise', lambda r, i: noise(r, i, None)), ('tune', lambda r, i: tune(r, i, musdb, solos, side))):
        names, j = [], 0
        while len(names) < many:
            j += 1
            n = f'{kind}-{j:04d}'
            if side_of(n) == side:
                names.append(n)
        for i, n in enumerate(names):
            path = f'{folder}/{side}/odd/{n}.m4a'
            if os.path.exists(path) and n in kept:
                out[n] = kept[n]
                continue
            r = np.random.default_rng(int(hashlib.sha256((salt + n).encode()).hexdigest()[:16], 16))
            x, what = f(r, i)
            out[n] = {'kind': kind, 'what': what, 'audio': path}
            if not os.path.exists(path):
                x = x[:LONG * SR]
                band.write(path, x / (np.quantile(np.abs(x), .9995) + 1e-9) * float(r.uniform(.3, .85)))
            json.dump({**kept, **out}, open(f'{folder}/{side}/odd.json', 'w'), indent=1)
        print(kind, len(names), flush=True)


if __name__ == '__main__':
    main(os.path.abspath(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4])
