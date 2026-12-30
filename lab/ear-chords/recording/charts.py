"""Charts for the owner to play: made up by dice, no known song. A proposal of round 4; nothing was recorded or heard with it.

    python3 charts.py SALT FOLDER [--clicks]

FOLDER/charts.txt   what the player reads: one chart after another, with the fingering of every chord
FOLDER/clicks/NN.wav  two bars of count-in, then the click to the end
FOLDER/truth.json   chord by chord with times from the first beat after the count-in (for the exam's maker alone)
"""
import hashlib, json, os, random, struct, sys, wave

OPEN = {'C': 'x32010', 'D': 'xx0232', 'Dm': 'xx0231', 'E': '022100', 'Em': '022000', 'F': '133211', 'G': '320003', 'A': 'x02220', 'Am': 'x02210',
        'Bm': 'x24432', 'B7': 'x21202', 'E7': '020100', 'A7': 'x02020', 'D7': 'xx0212', 'G7': '320001', 'C7': 'x32310', 'Am7': 'x02010', 'Em7': '022030',
        'Cmaj7': 'x32000', 'Fmaj7': 'xx3210', 'Dsus4': 'xx0233', 'Asus4': 'x02230', 'Cadd9': 'x32030', 'G/B': 'x20003', 'D/F#': '200232', 'C/G': '332010'}
KEYS = {'G': 'G C D Em Am Bm D7 Cadd9 G/B D/F# Em7', 'C': 'C F G Am Dm Em G7 Fmaj7 C/G Am7 G/B', 'D': 'D G A Bm Em A7 Asus4 Dsus4 D/F#',
        'A': 'A D E F#m Bm E7 A7 Asus4', 'E': 'E A B7 C#m F#m E7', 'Am': 'Am F C G Dm E7 Am7 Fmaj7', 'Em': 'Em C G D Am B7 Em7 Cmaj7'}
NAMES = 'C C# D Eb E F F# G Ab A Bb B'.split()
SHAPES = {'E': {'': (0, 2, 2, 1, 0, 0), 'm': (0, 2, 2, 0, 0, 0), '7': (0, 2, 0, 1, 0, 0), 'm7': (0, 2, 0, 0, 0, 0)},
          'A': {'': (None, 0, 2, 2, 2, 0), 'm': (None, 0, 2, 2, 1, 0), '7': (None, 0, 2, 0, 2, 0), 'm7': (None, 0, 2, 0, 1, 0)}}


def barre(root, kind):
    e, a = (root - 4) % 12, (root - 9) % 12
    s, f = ('E', e) if 1 <= e <= 8 and (e <= a or not 1 <= a <= 8) else ('A', a)
    return ''.join('x' if v is None else f'({v + f})' if v + f > 9 else str(v + f) for v in SHAPES[s][kind])


def power(root):
    e, a = (root - 4) % 12, (root - 9) % 12
    return f'{e}{e + 2}{e + 2}xxx' if e <= 7 else f'x{a}{a + 2}{a + 2}xx'


def chart(n, kind, sound, r):
    bpm = r.randrange(76, 133, 4) if kind != 'riff' else r.randrange(92, 141, 4)
    bars = min(20, max(8, round(36 * bpm / 240 / 4) * 4))
    if kind in ('strum', 'pick'):
        key = r.choice(sorted(KEYS))
        have = [c for c in KEYS[key].split() if c in OPEN]
        have = [have[0]] + r.sample(have[1:], min(len(have) - 1, r.choice((3, 4, 5))))
        finger = {c: OPEN[c] for c in have}
    else:
        tonic, minor = r.randrange(12), kind != 'barre' or r.random() < .5
        if kind == 'barre':
            steps = [(0, 'm'), (3, ''), (5, 'm'), (7, 'm'), (8, ''), (10, ''), (5, 'm7'), (10, '7')] if minor else [(0, ''), (2, 'm'), (4, 'm'), (5, ''), (7, ''), (9, 'm'), (2, 'm7'), (7, '7')]
            have = [steps[0]] + r.sample(steps[1:], 4)
            finger = {NAMES[(tonic + s) % 12] + k: barre((tonic + s) % 12, k) for s, k in have}
        else:
            have = [0] + r.sample([1, 3, 5, 6, 7, 8, 10], 4)
            finger = {NAMES[(tonic + s) % 12] + '5': power((tonic + s) % 12) for s in have}
    names = list(finger)
    lengths = {'riff': [[2, 1, 1], [1, 1, 2], [1.5, 1.5, 1], [2, 2]], 'power': [[4], [4], [2, 2]]}.get(kind, [[4], [4], [2, 2], [4]])

    def part():
        out, last = [], None
        for _ in range(4):
            bar = []
            for x in r.choice(lengths):
                last = r.choice([c for c in names if c != last]) if bar or out else names[0]
                bar.append((last, x))
            out.append(bar)
        return out
    a, b = part(), part()
    order = [a, a, b, a, b][:bars // 4]
    return {'n': n, 'kind': kind, 'sound': sound, 'bpm': bpm, 'bars': [bar for p in order for bar in p], 'finger': finger}


def text(c):
    how = {'strum': 'strum, any pattern you like, let it ring', 'pick': 'pick the strings one by one, let them ring', 'barre': 'strum or short chops',
           'power': 'eighths, palm-muted or open, as you like', 'riff': 'hit each chord where it stands; muted chugs between are fine'}[c['kind']]
    out = [f"No. {c['n']}   {c['bpm']} bpm   sound: {c['sound']}   {how}", '   ' + '   '.join(f'{k} {v}' for k, v in c['finger'].items())]
    for i in range(0, len(c['bars']), 4):
        out.append('   | ' + ' | '.join(' '.join(f'{k}({x:g})' if len(b) > 1 else k for k, x in b) for b in c['bars'][i:i + 4]) + ' |')
    return '\n'.join(out) + '\n'


def main(salt, folder, clicks):
    r = random.Random(hashlib.sha256(salt.encode()).digest())
    kinds = [('strum', 'clean')] * 6 + [('strum', 'a little dirt')] * 6 + [('pick', 'clean')] * 6 + [('barre', 'clean')] * 3 + [('barre', 'a little dirt')] * 3 + [('power', 'driven')] * 8 + [('riff', 'driven')] * 8
    charts = [chart(i + 1, k, s, r) for i, (k, s) in enumerate(kinds)]     # by sound, so that the amp is set three times or so
    truth = []
    for c in charts:
        t, chords, beat = 0.0, [], 60 / c['bpm']
        for bar in c['bars']:
            assert abs(sum(x for _, x in bar) - 4) < 1e-9
            for k, x in bar:
                chords.append({'t': round(t, 4), 'end': round(t + x * beat, 4), 'chord': k, 'frets': c['finger'][k]})
                t += x * beat
        truth.append({'n': c['n'], 'kind': c['kind'], 'bpm': c['bpm'], 'seconds': round(t, 2), 'chords': chords})
    os.makedirs(folder, exist_ok=True)
    open(f'{folder}/charts.txt', 'w').write('\n'.join(map(text, charts)))
    json.dump(truth, open(f'{folder}/truth.json', 'w'))
    if clicks:
        import math
        os.makedirs(f'{folder}/clicks', exist_ok=True)
        for c in charts:
            sr, beat = 8000, 60 / c['bpm']
            x = [0.0] * int(sr * beat * 4 * (len(c['bars']) + 2) + sr)
            for b in range(4 * (len(c['bars']) + 2)):
                f = 1600 if b % 4 == 0 else 1000
                for i in range(240):
                    x[int(b * beat * sr) + i] += .6 * math.sin(2 * math.pi * f * i / sr) * math.exp(-i / 60)
            with wave.open(f"{folder}/clicks/{c['n']:02d}.wav", 'wb') as w:
                w.setparams((1, 2, sr, 0, 'NONE', ''))
                w.writeframes(b''.join(struct.pack('<h', int(32767 * v)) for v in x))
    s = [t['seconds'] for t in truth]
    print(f'{len(s)} charts, {sum(s) / 60:.1f} min of music, {min(s):.0f} to {max(s):.0f} s; chords {sum(len(t["chords"]) for t in truth)}; with count-ins {sum(t["seconds"] + 480 / t["bpm"] for t in truth) / 60:.1f} min')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], '--clicks' in sys.argv)
