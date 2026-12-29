"""
The first judge's rule for one song of the catalogue (../../judge/MARKS.txt, ../../judge/catalogue.py), put to the chords that would be SHOWN: those told with
less than 0.5 are gaps on the page, so they are taken out before the sheet, the referee and the other listener are asked. The same for every song. Whether
the listener itself would show the song is asked of its whole answer: its own "show", or ../../judge/show.py where it has none.

    python catalogue2.py FOLDER ONE OPEN-OTHER,SEALED-OTHER KEPT SONG ... [--whole]

ONE: the listener's outputs; OTHER: those of the listener built another way (way a), for the first exam's open and sealed songs; KEPT: what the referee
heard before. --whole: nothing taken out (the rule as the first judge ran it).
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TOP = os.path.dirname(os.path.dirname(HERE))
sys.path[:0] = [TOP, os.path.join(TOP, 'judge')]
import chords as C  # noqa: E402
import referee as F  # noqa: E402
import score as R  # noqa: E402
import show  # noqa: E402
from weigh import both, same, truth_of  # noqa: E402

LEAST = 0.5


def read(path, least):
    d = json.load(open(path))
    keep = [c for c in d['chords'] if c['chord'] == 'N' or c.get('sure', 1) >= least]
    return d, {'key': C.key_of(d['key']) if d.get('key') else None, 'chords': [(c['t'], c['end'], R.freeze(C.parse(c['chord']))) for c in keep if c['end'] > c['t']]}


def judged(folder, one, others, kept, songs, least=LEAST):
    out = {}
    for side, other in zip(('open', 'sealed'), others.split(',')):
        T, S = R.load(folder, side), json.load(open(f'{folder}/{side}/songs.json'))
        real = {n: t for n, t in T.items() if t['set'] == 'real'}
        rows = R.score(real, lambda t: read(f'{one}/{t["id"]}.json', least)[1] if os.path.exists(f'{one}/{t["id"]}.json') else None)
        for n in (s for s in songs if s in real):
            t, r = T[n], rows[n]
            d, x = read(f'{one}/{n}.json', least)
            a, o = x['chords'], read(f'{other}/{n}.json', 0)[1]['chords']
            shows = bool(d['show']) if 'show' in d else not show.why_not(d, 'b')
            b, v, _ = F.hear(S[n]['parts']['bass'], S[n]['parts']['harmonic'], f'{kept}/{n}.npz')
            mine = [c for c in a if c[2]]
            s, l = F.judge(b, v, [c for c in truth_of(t) if c[2]], mine, same), F.judge(b, v, mine, [c for c in o if c[2]], same)
            goes = lambda j, k: j[k] / max(1e-9, j['one'] + j['other'])
            time, lay, wrong = r['time']['~root+mm'], r['loose']['lay'], r['loose']['wrongBest']
            sheet = (time >= .75 if t['timesGood'] else lay >= .85) and lay - wrong >= .10
            pairs = [(q, p[2], w[2]) for q, p, w in both(a, o) if p[2]]
            agree = sum(q for q, p, w in pairs if same(p, w)) / max(1e-9, sum(q for q, *_ in pairs))
            told = sum(c['end'] - c['t'] for c in d['chords'] if c['chord'] != 'N')
            ok = [shows, sheet or goes(s, 'other') >= .75, agree >= .8 or goes(l, 'one') >= .75]
            out[n] = {'may': all(ok), 'ok': ok, 'time': time, 'timesGood': t['timesGood'], 'goes': t['sheetGoes'], 'lay': lay, 'wrong': wrong, 'sheet': sheet, 'referee sheet': goes(s, 'other'), 'referee sheet s': s['one'] + s['other'],
                      'agree': agree, 'referee other': goes(l, 'one'), 'referee other s': l['one'] + l['other'], 'gap': 1 - sum(e - q for q, e, _ in mine) / max(1e-9, told), 'sure': (d.get('trust') or {}).get('sure'), 'hit': r['time']['hit'], 'extra': r['time']['extra'],
                      'bare': sum(e - q for q, e, c in mine if not C.third(c[1])) / max(1e-9, sum(e - q for q, e, _ in mine))}
    return out


def main():
    least = 0 if '--whole' in sys.argv else LEAST
    folder, one, others, kept, *songs = [a for a in sys.argv[1:] if not a.startswith('--')]
    for n, r in judged(folder, one, others, kept, songs, least).items():
        p = lambda x: f'{100 * x:.0f}'
        print(f"{n[:30].ljust(31)}{'MAY BE SHOWN' if r['may'] else 'not shown   '} listener {'show' if r['ok'][0] else 'HIDE'}{'' if r['sure'] is None else ' ' + format(r['sure'], '.2f')}; time {p(r['time'])}{'' if r['timesGood'] else '?'} order {p(r['lay'])} wrong song {p(r['wrong'])}{'' if r['goes'] else ' (sheet in doubt)'} -> {'ok' if r['sheet'] else 'NO'}; "
              f"referee against the sheet {p(r['referee sheet'])} of {r['referee sheet s']:.0f} s; other listener {p(r['agree'])}, referee against it {p(r['referee other'])} of {r['referee other s']:.0f} s -> {'ok' if r['ok'][2] else 'NO'}; left out {100 * r['gap']:.1f}% of what is told; without a third {p(r['bare'])}")


if __name__ == '__main__':
    main()
