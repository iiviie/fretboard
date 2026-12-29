"""
Little made-up songs to teach the ear with: chords of every kind and key played by many sorts of sound, with what gets in the way in real
recordings (tunes and riffs over the chords, passing bass notes, a voice and drums left behind by the separation, rooms, distortion).
Not the ruler's made-up songs: another program, other sounds, other harmony. Drawn from a number; the same number gives the same song.

    BANK=bank.npz python teach_songs.py OUT.npz-folder FROM TO      (each file: what `sound` hears by the half beat, and the chord played there)
"""
import os
import sys
import time

import numpy as np
from scipy.signal import butter, fftconvolve, lfilter, sosfilt

import sound as S

SR = S.SR
KINDS = {  # name: (notes above the root, how often)
    '': ([0, 4, 7], 36), 'm': ([0, 3, 7], 26), '5': ([0, 7], 4), '7': ([0, 4, 7, 10], 6), 'maj7': ([0, 4, 7, 11], 5), 'm7': ([0, 3, 7, 10], 7), 'sus4': ([0, 5, 7], 3), 'sus2': ([0, 2, 7], 2.5),
    'add9': ([0, 4, 7, 2], 2.5), '6': ([0, 4, 7, 9], 1.5), 'm6': ([0, 3, 7, 9], .8), 'dim': ([0, 3, 6], 2), 'dim7': ([0, 3, 6, 9], 1), 'm7b5': ([0, 3, 6, 10], 1.5), 'aug': ([0, 4, 8], 1.2), '9': ([0, 4, 7, 10, 2], 1), 'm9': ([0, 3, 7, 10, 2], 1), '7sus4': ([0, 5, 7, 10], .8),
}
NAMES = list(KINDS)
MAJOR = [(0, ''), (2, 'm'), (4, 'm'), (5, ''), (7, ''), (9, 'm'), (10, ''), (2, ''), (4, ''), (5, 'm')]
MINOR = [(0, 'm'), (3, ''), (5, 'm'), (7, 'm'), (7, ''), (8, ''), (10, ''), (5, ''), (2, 'dim'), (0, '')]
HOW = [.24, .1, .07, .2, .18, .13, .04, .015, .015, .01]
COLOUR = {'': ['', '', '', '', '7', 'maj7', 'sus4', 'sus2', 'add9', '6', '5'], 'm': ['m', 'm', 'm', 'm7', 'm7', 'm6', 'm9', '5'], 'dim': ['dim', 'dim7', 'm7b5']}


def harmony(r, slots):
    """[(slot from, to, root, kind, bass)], the key's notes."""
    minor = r.random() < .4
    tonic = int(r.integers(12))
    scale = {(tonic + s) % 12 for s in ([0, 2, 3, 5, 7, 8, 10] if minor else [0, 2, 4, 5, 7, 9, 11])}
    wild = r.random() < .3
    colour = r.choice([0, .15, .4, .8])
    power = r.random() < .08
    w = np.array([KINDS[k][1] for k in NAMES], float)
    pace = int(r.choice([2, 4, 4, 8, 8, 8, 16]))
    out, at, last = [], 0, None
    pool = MINOR if minor else MAJOR
    while at < slots:
        n = pace if r.random() < .75 else int(r.choice([2, 4, 6, 8, 3, 1]))
        if r.random() < .03:
            out.append((at, min(slots, at + n), -1, 'N', -1)); at += n; last = None
            continue
        if wild:
            root, kind = int(r.integers(12)), NAMES[r.choice(len(NAMES), p=w / w.sum())]
        else:
            s, q = pool[r.choice(len(pool), p=HOW)]
            root, kind = (tonic + s) % 12, q
            if r.random() < colour:
                kind = str(r.choice(COLOUR[q]))
            if power and q != 'dim':
                kind = '5'
        if (root, kind) == last:
            continue
        iv = KINDS[kind][0]
        bass = root if r.random() < .88 else (root + int(r.choice(iv[1:]))) % 12
        out.append((at, min(slots, at + n), root, kind, bass))
        last = (root, kind)
        at += n
    return out, scale


def hz(m, cents):
    return 440 * 2 ** ((m - 69 + cents / 100) / 12)


_bank = None


def bank():
    """Real electric guitar notes (teach_guitars.py bank), where there are any."""
    global _bank
    if _bank is None:
        path = os.environ.get('BANK')
        _bank = np.load(path)['x'].astype(np.float32) if path else np.zeros((0, 49, 1), np.float32)
    return _bank


class Voice:
    """A sort of sound; its notes are made once and kept."""
    def __init__(self, r, sort, cents):
        self.r, self.sort, self.cents, self.kept = r, sort, cents, {}
        self.bright = r.uniform(.6, 2.0) if sort != 'piano' else r.uniform(1.1, 2)
        self.pos = r.uniform(.08, .45)
        self.tau = r.uniform(.5, 2.2)
        self.odd = r.uniform(0, 1)
        self.bars = r.random(9) ** 2
        self.cut = r.uniform(500, 5000)
        self.vib = r.uniform(0, 14) if sort in ('string', 'voice') else 0
        # Two of three guitars are real ones, note by note.
        self.take = int(r.integers(len(bank()))) if sort == 'pluck' and len(bank()) and r.random() < .67 else None
        self.ratio = float(r.choice([1, 2, 3, 4, 7]))
        self.attack = {'pad': r.uniform(.02, .3), 'string': r.uniform(.03, .2), 'voice': .04}.get(sort, .003)

    def note(self, m):
        if m in self.kept:
            return self.kept[m]
        if self.take is not None and 40 <= m <= 88:
            near = min((k for k in range(49) if np.abs(bank()[self.take, k, :2000]).max() > 0), key=lambda k: abs(k + 40 - m))
            x = bank()[self.take, near]
            step = 2 ** ((m - 40 - near + (self.cents + self.r.normal(0, 4)) / 100) / 12)
            at = np.arange(int(len(x) / step) - 2) * step
            i = at.astype(int)
            self.kept[m] = (x[i] + (x[i + 1] - x[i]) * (at - i)).astype(np.float32)
            return self.kept[m]
        r, secs = self.r, 3.2
        t = np.arange(int(secs * SR), dtype=np.float32) / SR
        f = hz(m, self.cents + r.normal(0, 4))
        N = np.arange(1, max(2, min(26, int(9000 / f))) + 1)
        if self.sort in ('pluck', 'piano', 'bass'):
            stiff = {'pluck': 6e-5, 'piano': 3e-4, 'bass': 3e-5}[self.sort]
            fn = f * N * np.sqrt(1 + stiff * N * N)
            a = (np.abs(np.sin(np.pi * N * self.pos)) + .02) / N ** self.bright
            d = self.tau * np.sqrt(110 / f) / (1 + (fn / 1800))
        elif self.sort == 'organ':
            k = np.array([.5, 1.5, 1, 2, 3, 4, 5, 6, 8]); fn, a, d = f * k, self.bars + .02, np.full(9, 99.)
        elif self.sort == 'bell':
            fn = np.array([f, 2 * f, f * self.ratio, f * (self.ratio + 1)]); a, d = np.array([1, .3, .4, .15]), np.array([1.5, 1, .5, .3]) * self.tau
        else:  # pad, string, voice: a saw or a square through a filter
            fn = f * N
            a = np.where(N % 2 == 0, 1 - .9 * self.odd, 1) / N / np.sqrt(1 + (fn / self.cut) ** 4)
            d = np.full(len(N), 99.)
            if self.sort == 'voice':
                a = sum(q * np.exp(-.5 * ((fn - c) / b) ** 2) for q, c, b in ((1, r.uniform(300, 800), 130), (.7, r.uniform(900, 2200), 180), (.3, 2800, 250))) + .02 / N
        ok = fn < 10000
        fn, a, d = fn[ok], a[ok], d[ok]
        out = np.zeros(len(t), np.float32)
        wob = self.vib / 1200 * np.log(2) * np.sin(2 * np.pi * 5.4 * t + r.uniform(0, 6)) / (2 * np.pi * 5.4) if self.vib else 0
        for w, q, e in zip(fn, a, d):
            two = 2 if self.sort in ('pad', 'string', 'piano') else 1
            for x in range(two):
                g = w * (1 + (x - .5 * (two - 1)) * .0016)
                y = np.sin(2 * np.pi * g * (t + wob) + r.uniform(0, 6.28))
                out += (q / two) * (y * np.exp(-t / e) if e < 50 else y).astype(np.float32)
        k = max(8, int(self.attack * SR))
        out[:k] *= np.linspace(0, 1, k, dtype=np.float32)
        self.kept[m] = out / (np.sqrt((out[:SR] ** 2).mean()) + 1e-9)
        return self.kept[m]


def put(track, y, a, b, gain):
    """A note from second a to b."""
    i, n = int(a * SR), min(len(y), max(64, int((b - a) * SR)))
    n = min(n, len(track) - i)
    if i < 0 or n < 64:
        return
    s = y[:n] * gain
    k = min(n, int(.03 * SR))
    s[-k:] *= np.linspace(1, 0, k, dtype=np.float32)
    track[i:i + n] += s


def voicing(r, root, iv, bass, low, high, n):
    """n pitches between low and high, every note of the chord there if it can be."""
    pcs = [(root + i) % 12 for i in iv]
    pool = [m for m in range(low, high + 1) if m % 12 in pcs]
    if len(pool) <= n:
        return pool
    if r.random() < .5:  # close together
        i = int(r.integers(0, len(pool) - n + 1))
        return pool[i:i + n]
    must = [int(r.choice([m for m in pool if m % 12 == p])) for p in pcs if any(m % 12 == p for m in pool)]
    more = [m for m in pool if m not in must]
    r.shuffle(more)
    return sorted(must + more[:max(0, n - len(must))])


GUITAR = [40, 45, 50, 55, 59, 64]


def grip(r, root, iv, bass, capo):
    """A guitar's six strings, somewhere up the neck."""
    pcs = {(root + i) % 12 for i in iv}
    for _ in range(12):
        at = int(r.choice([0, 0, 0, 1, 2, 3, 5, 7]))
        got = []
        for s in GUITAR:
            f = [x for x in ([0] if at else []) * (r.random() < .2) + list(range(at, at + 4)) if (s + capo + x) % 12 in pcs]
            if f:
                got.append(s + capo + int(min(f)))
        low = [m for m in got if m % 12 == bass]
        if low:
            got = [m for m in got if m >= low[0]]
        if len({m % 12 for m in got}) >= min(3, len(pcs)):
            return got
    return got


def play(r, chords, clock, n, scale, cents):
    """The parts: harmony, bass, voice, drums."""
    H, B, V, D = (np.zeros(n, np.float32) for _ in range(4))
    many = int(r.choice([1, 1, 2, 2, 3]))
    for v in range(many):
        sort = str(r.choice(['guitar', 'guitar', 'rock', 'piano', 'organ', 'pad', 'string', 'bell']))
        voice = Voice(r, {'guitar': 'pluck', 'rock': 'pluck'}.get(sort, sort), cents)
        T = np.zeros(n, np.float32)
        way = str(r.choice(['strum', 'strum', 'pick', 'held'])) if sort in ('guitar', 'piano', 'bell', 'rock') else str(r.choice(['held', 'held', 'strum', 'pick']))
        low = int(r.integers(43, 62)); high = low + int(r.integers(12, 26)); size = int(r.integers(3, 6))
        capo = int(r.choice([0, 0, 1, 2, 3, 5]))
        dots = r.random(16) < r.uniform(.3, .9)
        order = r.integers(0, 6, 16)
        fifths = sort == 'rock' and r.random() < .5
        skip = r.random() < .15 and many > 1
        for a, b, root, kind, bass in chords:
            if root < 0 or (skip and r.random() < .5):
                continue
            iv = KINDS[kind][0]
            if sort in ('guitar', 'rock'):
                ms = grip(r, root, iv, bass, capo)
                if fifths:
                    m0 = 40 + (root - 40) % 12; ms = [m0, m0 + 7, m0 + 12]
                elif sort == 'rock' and r.random() < .5:
                    ms = ms[:4]
            else:
                ms = voicing(r, root, iv, bass, low, high, size)
            if not ms:
                continue
            on = [a] + [s for s in range(a + 1, b) if dots[s % 16]] if way != 'held' else [a]
            if way == 'held' and b - a > 8:
                on.append(a + 8)
            for i, s in enumerate(on):
                e = on[i + 1] if i + 1 < len(on) else b
                t0 = clock[s] + r.normal(0, .006)
                if way == 'pick':
                    m = ms[order[s % 16] % len(ms)] if i else ms[0]
                    put(T, voice.note(m), t0, clock[min(b, s + int(r.integers(1, 5)))], .8)
                    continue
                hit = ms if i == 0 or r.random() < .6 else ms[int(r.integers(0, max(1, len(ms) - 2))):]
                loud = r.uniform(.6, 1)
                for q, m in enumerate(hit):
                    put(T, voice.note(m), t0 + q * (.008 if sort in ('guitar', 'rock') else .001), clock[e] + .02, loud / np.sqrt(len(hit)))
        if sort == 'rock':
            x = T / (np.sqrt((T ** 2).mean()) + 1e-9)
            T = sosfilt(butter(2, [80, float(r.uniform(3000, 6000))], 'bandpass', fs=SR, output='sos'), np.tanh(x * r.uniform(1.5, 8))).astype(np.float32)
        T /= np.sqrt((T ** 2).mean()) + 1e-9
        H += T * 10 ** (r.uniform(-10, 0) / 20)
    # A tune or a riff over it, of the key's notes, now and then louder than the chords.
    def line(voice, track, busy, lo, hi, near):
        m = int(r.integers(lo, hi)); s = 0
        end = chords[-1][1]
        which = {}
        for a, b, root, kind, bass in chords:
            for x in range(a, b):
                which[x] = (root, kind)
        while s < end:
            d = int(r.choice([1, 1, 2, 2, 3, 4]))
            if r.random() < busy:
                root, kind = which[s]
                own = {(root + i) % 12 for i in KINDS[kind][0]} if root >= 0 else scale
                pool = [x for x in range(m - 6, m + 7) if lo <= x <= hi and x % 12 in (own if r.random() < near else scale)]
                if pool:
                    m = int(r.choice(pool))
                    put(track, voice.note(m), clock[s] + r.normal(0, .01), clock[min(end, s + d)], 1)
            s += d
    if r.random() < .55:
        T = np.zeros(n, np.float32)
        line(Voice(r, str(r.choice(['pluck', 'pad', 'bell', 'string', 'piano'])), cents), T, r.uniform(.3, .95), 55, 84, r.uniform(.2, .7))
        H += T / (np.sqrt((T ** 2).mean()) + 1e-9) * 10 ** (r.uniform(-16, 1) / 20)
    line(Voice(r, 'voice', cents), V, r.uniform(.5, .95), 52, 76, .5)
    V /= np.sqrt((V ** 2).mean()) + 1e-9
    # The bass: mostly the chord's lowest note.
    bv = Voice(r, str(r.choice(['bass', 'bass', 'bass', 'pad', 'organ'])), cents)
    has = r.random() < .85
    roam = r.choice([0, .1, .3, .6])
    keep = r.random() < .06   # one note held under everything
    dots = r.random(16) < r.uniform(.1, .9)
    pedal = None
    for a, b, root, kind, bass in chords:
        if root < 0:
            continue
        up = int(r.choice([0, 0, 0, 12]))
        m0 = 28 + (bass - 28) % 12 + up
        pedal = pedal or m0
        on = [a] + [s for s in range(a + 1, b) if dots[s % 16]]
        for i, s in enumerate(on):
            m = pedal if keep else m0
            if i and r.random() < roam:
                own = [28 + (root + x - 28) % 12 for x in KINDS[kind][0]]
                m = int(r.choice(own)) if r.random() < .6 else int(r.choice([x for x in range(28, 48) if x % 12 in scale]))
            if s == b - 1 and i and r.random() < roam:
                m = m0 + int(r.choice([-2, -1, 1, 2]))
            put(B, bv.note(m), clock[s] + r.normal(0, .006), clock[on[i + 1] if i + 1 < len(on) else b], 1)
    B = B / (np.sqrt((B ** 2).mean()) + 1e-9) * (10 ** (r.uniform(-5, 3) / 20) if has else 0)
    # Drums.
    t = np.arange(int(.25 * SR)) / SR
    kick = (np.sin(2 * np.pi * (50 * t + 6 * (1 - np.exp(-t * 30)))) * np.exp(-t * 15)).astype(np.float32)
    snare = (r.normal(size=len(t)) * np.exp(-t * 20) + .5 * np.sin(2 * np.pi * r.uniform(160, 240) * t) * np.exp(-t * 25)).astype(np.float32)
    for s in range(chords[-1][1]):
        if s % 8 in (0, 5) or (s % 8 == 4 and r.random() < .5):
            put(D, kick, clock[s], clock[s] + .25, 1)
        if s % 8 in (2, 6):
            put(D, snare, clock[s], clock[s] + .25, .7)
        put(D, snare[:900], clock[s], clock[s] + .04, .25)
    D /= np.sqrt((D ** 2).mean()) + 1e-9
    return H, B, V, D


def song(number, secs=26):
    r = np.random.default_rng(900000 + number)
    bpm = r.uniform(62, 172)
    slots = int(secs / (30 / bpm))
    clock = .3 + np.concatenate([[0], np.cumsum(30 / bpm * (1 + r.normal(0, .008, slots + 40)))])
    chords, scale = harmony(r, slots)
    cents = r.uniform(-45, 45)
    n = int((clock[slots] + .6) * SR)
    H, B, V, D = play(r, chords, clock, n, scale, cents)
    room = r.normal(size=int(.8 * SR)) * np.exp(-np.arange(int(.8 * SR)) / SR * r.uniform(5, 14))
    room = sosfilt(butter(1, [200, 5000], 'bandpass', fs=SR, output='sos'), room)
    room /= np.sqrt((room ** 2).sum())
    wet = r.uniform(0, .35)
    H = H + wet * fftconvolve(H, room)[:n]
    tilt = r.uniform(-.55, .55)   # duller or brighter
    H = lfilter([1, tilt], [1], H)
    if r.random() < .3:
        H = sosfilt(butter(1, r.uniform(90, 300), 'highpass', fs=SR, output='sos'), H)
    leak = lambda x, lo, hi: x * 10 ** (r.uniform(lo, hi) / 20)
    # What the separation gives: parts with a little of the others; or no parts at all: the whole.
    whole = r.random() < .15
    full = H + B + (leak(V, -6, 4) + leak(D, -8, 3) if whole else leak(V, -34, -12) + leak(D, -34, -14))
    full = full + r.normal(0, 10 ** r.uniform(-4, -2), n)
    if r.random() < .3:
        full = np.tanh(full / np.abs(full).max() * r.uniform(1, 3))
    C = S.spectrum(full.astype(np.float32))
    off, _ = S.cents_off(C)
    F = S.semitones(S.tuned(C, off))
    low = None if whole and r.random() < .5 else S.semitones(S.tuned(S.spectrum((B + leak(H, -34, -14) + 1e-4 * r.normal(size=n)).astype(np.float32)), off))[:48]
    late = r.normal(0, .012)
    edge = clock[:slots + 1] + late + r.normal(0, .008, slots + 1)
    lab = np.array([(root, NAMES.index(k) if k != 'N' else -1, bass) for a, b, root, k, bass in chords for _ in range(a, b)], np.int8)
    return F, low, edge * S.FPS, lab, (cents, off)


def slotted(F, low, edge):
    """What `ear.py` is given: see there."""
    import ear
    return ear.by_slot(F, low, edge)


if __name__ == '__main__':
    out, a, b = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    os.makedirs(out, exist_ok=True)
    t0 = time.time()
    for block in range(a, b, 20):
        path = f'{out}/{block:05d}.npz'
        if os.path.exists(path):
            continue
        X, Y, G = [], [], []
        for i in range(block, min(b, block + 20)):
            F, low, edge, lab, _ = song(i)
            X.append(slotted(F, low, edge)); Y.append(lab); G += [i] * len(lab)
        np.savez(path + '.part.npz', x=np.concatenate(X).astype(np.float16), y=np.concatenate(Y), song=np.array(G, np.int32))
        os.replace(path + '.part.npz', path)
        print(block, round(time.time() - t0), flush=True)
        if time.time() - t0 > 530:
            print('more to do'); break
