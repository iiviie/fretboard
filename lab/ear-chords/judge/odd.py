"""
Recordings a listener should say nothing about, and songs made harder on purpose.

    python odd.py FOLDER try            the ones the show-or-not rule was set on
    python odd.py FOLDER last           others of the same kinds, made beforehand, heard once at the end
    python odd.py FOLDER bent SONGS     songs of SONGS (a songs.json) played a third of a semitone off, and with a key change half way

Speech is macOS's own voices reading made-up sentences; drums and voices alone are MUSDB18-HQ stems; tunes alone are GuitarSet's solos.
None of it leaves this machine. FOLDER/songs.json is what a listener's list of songs looks like; FOLDER/bent.json says what was done.
"""
import io
import json
import os
import subprocess
import sys
import zipfile

import numpy as np
import soundfile as sf

SR = 44100
DATA = os.path.expanduser('~/datasets')
PARTS = ('vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'harmonic')
TALK = {
    'try': [('Samantha', 'Good evening, and welcome to the gardening hour. Tonight we talk about soil, and why it matters more than the seed. Take a handful and press it. If it holds together, there is clay in it. If it runs through your fingers, there is sand. Most plants want something in between, and the way to get there is slow: leaves, compost, and patience. ')],
    'last': [('Daniel', 'The train to the coast leaves at ten past nine. It stops at every village on the way, and nobody minds, because the window is the best part of the journey. First come the orchards, then the long bridge, and then, if the weather is kind, the sea. Bring a coat, because the wind out there does not read the forecast. '),
             ('Karen', 'To mend a chair you need glue, a clamp, and a free afternoon. Clean the joint first. Old glue will not hold new glue. Put it together dry, look at it from every side, and only then open the bottle. Leave it alone until tomorrow. That is the hard part, and it is the part most people skip. '),
             ('Moira', 'There were three clocks in the hall and none of them agreed. My grandmother said that was the point. One was for getting up, one was for tea, and the third, which was always slow, was for guests who should have gone home. '),
             ('Grandpa (English (US))', 'When I was a boy we measured the snow with a broom handle. Four notches was a normal winter. One year it went over the top, and we dug a tunnel to the shed, and kept the door open with a barrel. ')],
}
TRACKS = {'try': ['BKS - Too Much', 'Cristina Vane - So Easy'], 'last': ['Little Chicago\'s Finest - My Own', 'The Long Wait - Dark Horses', 'Forkupines - Semantics', 'AM Contra - Heart Peripheral']}
SOLOS = {'try': ['00_Rock1-130-A', '02_Funk1-97-C', '04_SS3-98-C'], 'last': ['01_BN2-131-B', '03_Rock2-85-F', '05_Jazz2-110-Bb', '00_SS3-84-Bb']}


def put(folder, name, song, parts, out, kind):
    d = f'{folder}/{name}'
    os.makedirs(f'{d}/parts', exist_ok=True)
    sf.write(f'{d}/song.flac', np.clip(song, -1, 1), SR)
    for k, x in parts.items():
        sf.write(f'{d}/parts/{k}.flac', np.clip(x, -1, 1), SR)
    out[name] = {'set': kind, 'audio': f'{d}/song.flac', 'parts': {k: f'{d}/parts/{k}.flac' for k in parts}}


def leak(x, dice, into):
    """What a separator leaves in the parts a sound isn't in: 35 dB under it, with a little hiss."""
    return {k: 10 ** (-35 / 20) * x + dice.normal(0, 1e-4, len(x)) for k in into}


def spoken(voice, words, seconds=60):
    tmp = f'/{os.environ["TMPDIR"].strip("/")}/odd-{os.getpid()}.aiff'
    subprocess.run(['say', '-v', voice, '-o', tmp, words * 6], check=True)
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', tmp, '-t', str(seconds), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    os.remove(tmp)
    return np.frombuffer(raw, np.float32).astype(float)


def stem(track, part, start=30, seconds=60):
    x, sr = sf.read(f'{DATA}/musdb18hq/test/{track}/{part}.wav', start=start * SR, frames=seconds * SR)
    return x.mean(1)


def odd(folder, which):
    out = {}
    dice = np.random.default_rng(1 if which == 'try' else 2)
    rest = lambda *own: [p for p in PARTS if p not in own]
    for voice, words in TALK[which]:
        x = spoken(voice, words)
        n = f"{which}-speech-{voice.split()[0].lower()}"
        put(folder, n, x, {'vocals': x, **leak(x, dice, rest('vocals'))}, out, 'speech')
        put(folder, n + '-whole', x, {}, out, 'speech')
    for t in TRACKS[which]:
        n = t.split(' - ')[0].lower().replace(' ', '-').replace("'", '')
        x = stem(t, 'drums')
        put(folder, f'{which}-drums-{n}', x, {'drums': x, **leak(x, dice, rest('drums'))}, out, 'drums')
        put(folder, f'{which}-drums-{n}-whole', x, {}, out, 'drums')
        v = stem(t, 'vocals')
        put(folder, f'{which}-voice-{n}', v, {'vocals': v, **leak(v, dice, rest('vocals'))}, out, 'voice')
    n = 45 * SR
    still = np.zeros(n)
    hiss = dice.normal(0, 3e-4, n)
    put(folder, f'{which}-silence', still, {p: still for p in PARTS}, out, 'silence')
    put(folder, f'{which}-hiss', hiss, {p: hiss * .3 for p in PARTS}, out, 'silence')
    f = np.fft.rfftfreq(n, 1 / SR)
    sea = np.fft.irfft(np.fft.rfft(dice.normal(0, 1, n)) / np.sqrt(np.maximum(f, 20)), n)
    sea *= .1 / sea.std() * (1 + .6 * np.sin(2 * np.pi * np.arange(n) / SR / 7))
    put(folder, f'{which}-sea', sea, {p: sea * .3 for p in PARTS}, out, 'noise')
    z = zipfile.ZipFile(f'{DATA}/guitarset/audio_mono-mic.zip')
    for s in SOLOS[which]:
        x, sr = sf.read(io.BytesIO(z.read(f'{s}_solo_mic.wav')))
        assert sr == SR
        put(folder, f'{which}-tune-{s}', x, {}, out, 'tune')
    json.dump(out, open(f'{folder}/songs.json', 'w'), indent=1)
    print(len(out), 'recordings')


def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.float32).astype(float)


def bent(folder, songs, names, cents=(33.3, -33.3), up=(2, 1)):
    """Off by a third of a semitone: played that much faster or slower. A key change: from half way on, everything `up` semitones higher at the same speed."""
    import librosa
    import soxr
    songs = json.load(open(songs))
    out, told = {}, {}
    for i, n in enumerate(names):
        s = songs[n]
        c = cents[i % len(cents)]
        r = 2 ** (c / 1200)
        fast = lambda x: soxr.resample(x, SR * r, SR)
        put(folder, f'off-{n}', fast(load(s['audio'])), {k: fast(load(p)) for k, p in s['parts'].items()}, out, 'off')
        told[f'off-{n}'] = {'of': n, 'cents': c, 'speed': r}
        half, k = json.load(open(folder + '/half.json'))[n], up[i % len(up)]
        keep = [p for p in ('bass', 'drums', 'vocals', 'harmonic') if p in s['parts']]
        def higher(x, move=True):
            a = int(half * SR)
            return np.concatenate([x[:a], librosa.effects.pitch_shift(x[a:], sr=SR, n_steps=k, n_fft=4096) if move else x[a:]])
        parts = {p: higher(load(s['parts'][p]), p != 'drums') for p in keep}
        # The whole recording is put together from its parts, so that the drums stay as they are.
        whole = sum(parts[p][:min(map(len, parts.values()))] for p in ('drums', 'vocals', 'harmonic'))
        put(folder, f'up-{n}', whole, parts, out, 'up')
        told[f'up-{n}'] = {'of': n, 'up': k, 'from': half}
        print(n, flush=True)
    json.dump(out, open(f'{folder}/songs.json', 'w'), indent=1)
    json.dump(told, open(f'{folder}/bent.json', 'w'), indent=1)


if __name__ == '__main__':
    folder = os.path.abspath(sys.argv[1])
    os.makedirs(folder, exist_ok=True)
    if sys.argv[2] == 'bent':
        bent(folder, sys.argv[3], sys.argv[4:])
    else:
        odd(folder, sys.argv[2])
