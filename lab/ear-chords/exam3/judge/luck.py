"""
How much of a pass or a miss is luck: the songs of an opened part drawn again, as many of every set and kind as there are, and the marks asked again.

    python luck.py ROWS.json one|other ODD_SHOWN marks2.json [--draws 2000]

ROWS.json is what ../../exam2/judge/after.py writes (a row a song; it stays on the machine that holds the songs). ODD_SHOWN: "tune=1" and the like, how many wrong
inputs were shown; "" for none (they are not drawn again). Beside each mark: what was reached, how often it is reached in the draws, and where 95 of 100 draws fall.
"""
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(HERE)), 'exam2'))
import score2 as S  # noqa: E402


def mean_only(v, draws=0):
    v = [x for x in v if x is not None]
    return (float(np.mean(v)),) * 3 if v else None


def main():
    a = sys.argv[1:]
    draws = int(a[a.index('--draws') + 1]) if '--draws' in a else 2000
    rows = json.load(open(a[0]))[a[1]]
    odd = {k: [0, 0, []] for k in ('speech', 'drums', 'noise', 'tune')}
    for x in filter(None, a[2].split(',')):
        k, n = x.split('=')
        odd[k][1] = int(n)
    marks = {k: v for k, v in json.load(open(a[3])).items() if k != 'should'}
    S.spread = mean_only
    kinds = {}
    for r in rows:
        kinds.setdefault((r['set'], r['kind']), []).append(r)
    ok = lambda m, v: v is not None and (v <= marks[m] if m.split('/')[1] in S.LOW else v >= marks[m])
    t = S.table(rows)
    now = {m: S.number(t, odd, m) for m in marks}
    ask = [m for m in marks if now[m] is not None]
    r, got, all_ = np.random.default_rng(3), {m: [] for m in ask}, []
    for _ in range(draws):
        t = S.table([x[i] for x in kinds.values() for i in r.integers(0, len(x), len(x))])
        v = {m: S.number(t, odd, m) for m in ask}
        for m in ask:
            got[m].append(v[m])
        all_.append(sum(not ok(m, v[m]) for m in ask))
    for m in marks:
        if m not in ask:
            print(f'  not judged   {m}')
            continue
        g = np.array([np.nan if x is None else x for x in got[m]], float)
        lo, hi = np.nanpercentile(g, [2.5, 97.5])
        print(f"  {'reached    ' if ok(m, now[m]) else 'NOT reached'}  {m.ljust(28)} {now[m]:.3f} ({lo:.3f} to {hi:.3f}), mark {marks[m]}; reached in {100 * np.mean([ok(m, x) for x in got[m]]):3.0f} of 100 draws")
    print(f"  {sum(ok(m, now[m]) for m in ask)} of {len(ask)} judged marks reached, {len(marks) - len(ask)} not judged; all judged ones in {100 * np.mean([x == 0 for x in all_]):.0f} of 100 draws, all but one or better in {100 * np.mean([x <= 1 for x in all_]):.0f}")


if __name__ == '__main__':
    main()
