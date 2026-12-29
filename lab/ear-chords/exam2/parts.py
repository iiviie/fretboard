"""
A recording's parts, taken out of the recording as the app does it (server/audio.ts): Demucs htdemucs_6s with a seeded shift (one pass where the app
takes the mean of two); harmonic = the recording without voice and drums. Not the parts the song was made of: a new song on the site has none of those.

    uv run --no-project --python 3.11.17 --with-requirements ../../../scripts/requirements-demucs.txt python parts.py FOLDER/SIDE

For every NAME.m4a of FOLDER/SIDE/audio and FOLDER/SIDE/odd → FOLDER/SIDE/parts/NAME/{vocals,drums,bass,guitar,piano,other,harmonic}.m4a.
Goes on where it stopped; stops by itself after nine minutes with exit 3 if there is more to do.
"""
import hashlib
import os
import random
import subprocess
import sys
import time

import numpy as np
import torch
from demucs.apply import apply_model
from demucs.pretrained import get_model

T0 = time.time()
folder = os.path.abspath(sys.argv[1])
todo = {f[:-4]: {'audio': f'{folder}/{w}/{f}'} for w in ('audio', 'odd') if os.path.isdir(f'{folder}/{w}') for f in sorted(os.listdir(f'{folder}/{w}')) if f.endswith('.m4a') and '.part' not in f}
# Mixed, so that a run cut short has some of each kind.
todo = dict(sorted(todo.items(), key=lambda x: hashlib.sha256(x[0].encode()).hexdigest()))
todo = {n: s for n, s in todo.items() if not os.path.exists(f'{folder}/parts/{n}/harmonic.m4a')}
if not todo:
    sys.exit('all have their parts')
model = get_model('htdemucs_6s')
model.eval()
dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
SR = model.samplerate


def write(path, x):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'aac', '-b:a', '96k', path], input=np.clip(x, -1, 1).astype(np.float32).tobytes(), check=True)


for n, s in todo.items():
    if time.time() - T0 > 520:
        print('more to do', flush=True)
        sys.exit(3)
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', s['audio'], '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    x = torch.from_numpy(np.frombuffer(raw, np.float32).reshape(-1, 2).T.copy())
    random.seed(0)
    torch.manual_seed(0)
    ref = x.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    with torch.no_grad():
        y = apply_model(model, ((x - mean) / std)[None], device=dev, shifts=1, split=True, overlap=0.25)[0].cpu() * std + mean
    got = {k: y[i].mean(0).numpy() for i, k in enumerate(model.sources)}
    d = f'{folder}/parts/{n}'
    os.makedirs(d, exist_ok=True)
    for k, v in got.items():
        write(f'{d}/{k}.m4a', v)
    write(f'{d}/harmonic.part.m4a', x.mean(0).numpy() - got['vocals'] - got['drums'])
    os.replace(f'{d}/harmonic.part.m4a', f'{d}/harmonic.m4a')
    print(n, dev, round(x.shape[1] / SR), 's of music,', round(time.time() - T0), 's since the start', flush=True)
print('done')
