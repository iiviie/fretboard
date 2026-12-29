"""
Sheet or listener? For every real song: where they part, whom the referee goes with; the two listeners against each other the same way.

    python settle.py FOLDER open|sealed OUTPUTS OTHER-OUTPUTS [SONG ...] [--every]

--every prints the stretches of the songs named (chords only, for the judge's eyes: nothing of it is kept in the repo).
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]
import chords as C  # noqa: E402
import referee as F  # noqa: E402
import score as R  # noqa: E402
from weigh import both, same, truth_of  # noqa: E402


def track(path):
    return [(c['t'], c['end'], R.freeze(C.parse(c['chord']))) for c in json.load(open(path))['chords']]


def main():
    folder, side, one, two = sys.argv[1:5]
    every = '--every' in sys.argv
    want = [a for a in sys.argv[5:] if not a.startswith('--')]
    songs, T = json.load(open(f'{folder}/{side}/songs.json')), R.load(folder, side)
    os.makedirs(f'{folder}/judge/kept', exist_ok=True)
    for n, t in T.items():
        if t['set'] != 'real' or (want and n not in want):
            continue
        b, x, tune = F.hear(songs[n]['parts']['bass'], songs[n]['parts']['harmonic'], f'{folder}/judge/kept/{n}.npz')
        sheet = [(p, q, c) for p, q, c in truth_of(t) if c]
        a, o = track(f'{one}/{n}.json'), track(f'{two}/{n}.json')
        r = F.judge(b, x, sheet, [c for c in a if c[2]], same, show=every)
        s = F.judge(b, x, [c for c in a if c[2]], [c for c in o if c[2]], same)
        whole = sum(d for d, *_ in both(sheet, a))
        agree = sum(d for d, p, q in both(a, o) if same(p[2], q[2])) / sum(d for d, *_ in both(a, o))
        told = r['one'] + r['other']
        print(f"{n[:36].ljust(37)}{'' if t['sheetGoes'] else 'sheet? '}{'' if t['timesGood'] else 'times? '}sheet and listener part for {sum(r.values()):.0f} of {whole:.0f} s: the referee goes with the sheet {r['one']:.0f}, the listener {r['other']:.0f} ({100 * r['other'] / max(told, 1e-9):.0f}%), can't tell {r['neither']:.0f}"
              f"  |  the two listeners agree {100 * agree:.0f}%; where not: this one {s['one']:.0f}, the other {s['other']:.0f}, can't tell {s['neither']:.0f}", flush=True)


if __name__ == '__main__':
    main()
