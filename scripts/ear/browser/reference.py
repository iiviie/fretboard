"""
What the Python listener makes of recordings heard as a visitor's browser hears them: the recording alone, without separated parts. Every step is kept, so that
the browser's (src/lib/hear) can be held against it one by one.

    python scripts/ear/browser/reference.py OUT --models MODELS song.m4a…
    python scripts/ear/browser/reference.py OUT --tabs          (after compare.ts wrote each song's bars, song.json: its rhythm, tab.json)

OUT/<name>/: y.f32 (the sound, mono at 22050), one .bin for each array of listen.hear (float32, as it is after float16), notes-onset.bin (where the strike
listener hears notes begin), d.json (shapes and plain numbers), ear.json (listen.tell), raw.json (the same without the tidy-up), cost.json. Nothing of it is to be committed.
"""
import argparse
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import numpy as np

import ears as H
import listen as L
import tab

p = argparse.ArgumentParser()
p.add_argument('out')
p.add_argument('songs', nargs='*')
p.add_argument('--models')
p.add_argument('--tabs', action='store_true')
a = p.parse_intermixed_args()  # (the songs may stand before --models or after it)
if a.tabs:
    for name in sorted(os.listdir(a.out)):
        to = os.path.join(a.out, name)
        if os.path.exists(f'{to}/song.json'):
            onset = np.fromfile(f'{to}/notes-onset.bin', '<f4').reshape(-1, 88).astype(float)
            maps = {'onset': onset, 'note': np.zeros_like(onset), 'string': None, 'bar': .6, 'by': 'basic-pitch'}  # (how long a note sounds has no say in a rhythm)
            json.dump(tab.tell(json.load(open(f'{to}/song.json')), maps, 'band'), open(f'{to}/tab.json', 'w'))
    sys.exit()
ears = H.Ears(a.models, 2)
for f in a.songs:
    name = os.path.splitext(os.path.basename(f))[0]
    to = os.path.join(a.out, name)
    os.makedirs(to, exist_ok=True)
    t0 = time.time()
    d = L.hear(f, {}, ears)
    t1 = time.time()
    told = L.tell(d)
    t2 = time.time()
    y = H.load(f)
    maps = tab.hear(y, a.models)
    t3 = time.time()
    shapes = {}
    for k, v in {**d, 'notes-onset': maps['onset'], 'y': y}.items():
        if isinstance(v, np.ndarray):
            v.astype('<f4').tofile(f'{to}/{k}.bin')
            shapes[k] = list(v.shape)
        else:
            shapes[k] = float(v)
    json.dump(shapes, open(f'{to}/d.json', 'w'))
    json.dump(told, open(f'{to}/ear.json', 'w'))
    json.dump(L.tell(d, M=None), open(f'{to}/raw.json', 'w'))
    json.dump({'hear': round(t1 - t0, 2), 'tell': round(t2 - t1, 2), 'notes': round(t3 - t2, 2), 'seconds': d['seconds']}, open(f'{to}/cost.json', 'w'))
    print(name, open(f'{to}/cost.json').read(), told['key'], told['bpm'], told['bar'], len(told['chords']), flush=True)
