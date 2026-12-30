"""
One turn (570 s at most) of a frozen listener on a list; it goes on where it stopped. Ends with 0: done, 3: more to do.

    python turn.py EXAM MODELS new|old LIST OUT [more]          EXAM/judge/new and EXAM/judge/old: the listeners as `git archive` gives them; macOS only

The listener can't read the truth, the secret or what the exam was made from, and has no network. Only its own process group is ended.
"""
import os, signal, subprocess, sys
X, models, who, lst, out, *more = sys.argv[1:]
X = os.path.abspath(X)
J = f'{X}/judge'
B = f'{J}/{who}/lab/ear-chords/recogniser'
deny = ' '.join(f'(deny file-read* (subpath "{X}/{d}"))' for d in ('truth', 'get', 'secret.txt'))
box = f'(version 1)(allow default)(deny network*){deny}'
env = {**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'}
cmd = ['sandbox-exec', '-p', box, 'uv', 'run', '--offline', '--no-project', '--quiet', '--python', '3.11', '--with-requirements', f'{B}/requirements.txt', 'python', f'{B}/listen.py',
       '--list', lst, out, '--models', models, '--without', 'lvc', '--threads', '4', *more]
p = subprocess.Popen(cmd, env=env, start_new_session=True)
try:
    sys.exit(p.wait(570))
except subprocess.TimeoutExpired:
    os.killpg(p.pid, signal.SIGTERM)
    try: p.wait(10)
    except subprocess.TimeoutExpired: os.killpg(p.pid, signal.SIGKILL)
    sys.exit(3)
