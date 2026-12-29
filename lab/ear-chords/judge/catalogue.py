"""
Each song named, by the marks' own rule: may listener ONE's chords be shown? OTHER is the listener built another way.

    python catalogue.py FOLDER ONE-WAY open=ONE,OTHER sealed=ONE,OTHER SONG ...
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]
import referee as F  # noqa: E402
import score as R  # noqa: E402
import show  # noqa: E402
from settle import track  # noqa: E402
from weigh import both, same, truth_of  # noqa: E402


def main():
    folder, way = sys.argv[1:3]
    outs = {a.split('=')[0]: a.split('=')[1].split(',') for a in sys.argv[3:] if '=' in a}
    for side, (one, two) in outs.items():
        T, songs = R.load(folder, side), json.load(open(f'{folder}/{side}/songs.json'))
        rows = R.score({n: t for n, t in T.items() if t['set'] == 'real'}, lambda t: R.output(f'{one}/{t["id"]}.json'))
        for n in (a for a in sys.argv[3:] if a in rows):
            t, r = T[n], rows[n]
            hid = show.why_not(json.load(open(f'{one}/{n}.json')), way)
            a, o = track(f'{one}/{n}.json'), track(f'{two}/{n}.json')
            b, x, _ = F.hear(songs[n]['parts']['bass'], songs[n]['parts']['harmonic'], f'{folder}/judge/kept/{n}.npz')
            mine = [c for c in a if c[2]]
            s = F.judge(b, x, [c for c in truth_of(t) if c[2]], mine, same)
            l = F.judge(b, x, mine, [c for c in o if c[2]], same)
            goes = lambda j, k: j[k] / max(1e-9, j['one'] + j['other'])
            time, lay, wrong = r['time']['~root+mm'], r['loose']['lay'], r['loose']['wrongBest']
            by_sheet = (time >= .75 if t['timesGood'] else lay >= .85) and lay - wrong >= .10
            pairs = [(d, p, q) for d, p, q in both(a, o) if p[2]]
            agree = sum(d for d, p, q in pairs if same(p[2], q[2])) / sum(d for d, *_ in pairs)
            whole = sum(d for d, p, q in both(a, o) if same(p[2], q[2])) / sum(d for d, *_ in both(a, o))
            ok = [not hid, by_sheet or goes(s, 'other') >= .75, agree >= .8 or goes(l, 'one') >= .75]
            print(f"{n[:34].ljust(35)} {'MAY BE SHOWN' if all(ok) else 'NOT SHOWN   '} rule {'show' if ok[0] else 'hide'}; time {100 * time:.0f}{'' if t['timesGood'] else '?'} order {100 * lay:.0f} wrong song {100 * wrong:.0f}{'' if t['sheetGoes'] else ' (sheet in doubt)'}; "
                  f"parted from the sheet, the referee goes with the listener {100 * goes(s, 'other'):.0f}% of {s['one'] + s['other']:.0f} s; other listener agrees {100 * agree:.0f}% where a chord is told ({100 * whole:.0f}% of all)")


if __name__ == '__main__':
    main()
