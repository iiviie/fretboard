"""
Where the beats fall, and how fast. The drums lead where there are drums; what the harmony's parts strike helps, and stands in where there
are none. One pass over the song finds the best row of beats: each on something struck, the steps between them steady, the
speed free to drift. How often a whole beat's step is meant, not half or twice it, is weighed by what people tap (around 110 a minute).
"""
import numpy as np

FPS = 22050 / 512
UP = 2            # the grid is twice as fine as the frames
SLOW, FAST = 54.0, 190.0
LATE = 0.032      # what is measured as struck comes this much after the stroke (s): measured on made-up songs


def even(x, secs=3.0):
    """Struck against what is usual around it: loud and quiet passages count alike."""
    n = max(3, int(secs * FPS) | 1)
    k = np.hanning(n + 2)[1:-1]
    k /= k.sum()
    pad = lambda v: np.convolve(np.pad(v, n // 2, mode='reflect' if len(v) > n else 'edge'), k, 'valid')
    m = pad(x)
    s = np.sqrt(np.maximum(pad((x - m) ** 2), 0)) + 0.1 * x.std() + 1e-6
    return np.clip((x - m) / s, -1, 4)


def blend(h):
    """One line of strokes: the drums where they play, the harmony, the whole."""
    tune = even(h['struck'])
    env = 0.5 * even(h['mix']) + 0.35 * tune
    if 'drums' in h:
        on = np.convolve(h['drums_loud'], np.ones(87) / 87, 'same') > 0.12 * np.percentile(h['loud'], 90)
        on = np.convolve(on, np.ones(43) / 43, 'same')
        env = env + on * (0.9 * even(h['drums']) - 0.2 * tune) + (1 - on) * 0.4 * tune
    return env


def steady(env):
    """The whole song's step by how the line repeats itself: [(bpm, strength)] for every speed looked at."""
    n = 1 << int(np.ceil(np.log2(2 * len(env))))
    F = np.fft.rfft(env - env.mean(), n)
    ac = np.fft.irfft(np.abs(F) ** 2)[:len(env)]
    ac = ac / (ac[0] + 1e-9)
    bpm = np.geomspace(SLOW, FAST, 160)
    lag = 60 / bpm * FPS
    at = lambda x: np.interp(x, np.arange(len(ac)), ac)
    # A beat's step comes back once, twice, four times over.
    s = at(lag) + 0.7 * at(2 * lag) + 0.35 * at(3 * lag) + 0.7 * at(4 * lag)
    return bpm, s


def track(h):
    """-> {'beats': seconds, 'bpm', 'steady': 0 to 1}"""
    env = blend(h)
    bpm, s = steady(env)
    taste = np.exp(-0.5 * (np.log2(bpm / 108) / 0.55) ** 2)
    centre = bpm[np.argmax(np.maximum(s, 0) * taste)]
    x = np.interp(np.arange(len(env) * UP) / UP, np.arange(len(env)), env)
    x = np.convolve(x, [0.25, 0.5, 0.25], 'same')
    step = 60 / centre * FPS * UP
    ps = np.arange(max(4, int(step * 0.80)), int(np.ceil(step * 1.25)) + 1)
    K, N = len(ps), len(x)
    lean = -0.5 * (np.log(ps / step) / 0.10) ** 2 * 0.25           # near the song's speed
    move = -0.5 * (np.subtract.outer(np.log(ps), np.log(ps)) / 0.035) ** 2   # and near the last step: [this, before]
    best = np.full((N, K), -1e9)
    back = np.zeros((N, K), np.int16)
    start = int(ps[-1])
    pad = 0.0
    for t in range(N):
        at = t - ps
        ok = at >= 0
        if t < start:
            best[t] = pad
        if ok.any():
            j = np.nonzero(ok)[0]
            c = best[at[j]] + move[j]            # [this step, the step before]
            b = c.argmax(1)
            v = c[np.arange(len(j)), b] + lean[j]
            better = v > best[t, j]
            best[t, j[better]] = v[better]
            back[t, j[better]] = b[better] + 1
        best[t] += x[t]
    last = np.arange(max(0, N - int(ps[-1])), N)
    t, k = np.unravel_index(best[last].argmax(), (len(last), K))
    t = int(last[t])
    beats, steps = [], []
    while True:
        beats.append(t)
        b = back[t, k]
        if b == 0:
            break
        steps.append(ps[k])
        t, k = t - int(ps[k]), int(b) - 1
    beats = np.array(beats[::-1], float)
    # Each to the top of what is struck there.
    i = np.clip(beats.astype(int), 1, N - 2)
    a, b, c = x[i - 1], x[i], x[i + 1]
    top = (b >= a) & (b >= c) & (b > 0.3)
    beats[top] += np.clip(0.5 * (a - c)[top] / (a - 2 * b + c - 1e-9)[top], -0.5, 0.5)
    times = beats / UP / FPS - LATE
    if len(times) < 4:   # too short to have a beat of its own
        times = np.arange(0.1, max(1.0, len(env) / FPS), min(.5, len(env) / FPS / 5))
    step = np.median(np.diff(times))
    return {'beats': times, 'bpm': 60 / step, 'steady': float(np.clip(np.interp(60 / step, bpm, s) / 2.75, 0, 1)), 'env': env}


def slots(beats, frames, parts=2):
    """
    The song cut at every beat and `parts` - 1 times between: borders in frames, from its first to its last; steps go on where no beat was found.
    -> (borders, which slot is the first that begins on a beat)
    """
    b = beats * FPS
    step = np.median(np.diff(b))
    before = np.arange(b[0] - step, 0, -step)[::-1]
    after = np.arange(b[-1] + step, frames, step)
    b = np.concatenate([before, b, after])
    e = np.concatenate([b[:-1] + (b[1:] - b[:-1]) * k / parts for k in range(parts)] + [b[-1:]])
    # The piece before the first beat, cut the same way.
    lead = np.arange(b[0] - step / parts, 1, -step / parts)
    e = np.sort(np.concatenate([lead, e]))
    e = e[(e > 1) & (e < frames - 1)]
    first = 1 + int(np.argmin(np.abs(e - b[b > 1][0])))
    return np.concatenate([[0], e, [frames]]), first % parts


def half_beats(beats, frames):
    return slots(beats, frames)[0]
