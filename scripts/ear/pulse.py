"""From how likely a beat is at each moment (ears.beat_logits) to beats, bars and a tempo."""
import numpy as np

from ears import peaks


def steady(b):
    """Beats with the missed ones put back: where a gap is two, three or four of its neighbours' steps, it is divided."""
    if len(b) < 8:
        return b
    out = [b[0]]
    step = np.diff(b)
    for i in range(len(step)):
        near = np.median(np.delete(step[max(0, i - 6):i + 7], min(i, 6))) if len(step) > 1 else step[i]
        n = int(round(step[i] / near))
        if 2 <= n <= 8 and abs(step[i] / n / near - 1) < 0.15:
            out += [b[i] + step[i] * k / n for k in range(1, n)]
        out.append(b[i + 1])
    return np.array(out)


def longest(on):
    """How many in a row are true, at most."""
    edge = np.flatnonzero(np.diff(np.concatenate([[0], np.asarray(on, int), [0]])))
    return int((edge[1::2] - edge[::2]).max(initial=0))


def one_step(logit, found, off=0.12, few=0.08, half=0.67, row_of=8):
    """
    The network may count in beats here and in half beats there. Where its steps fall into two sizes, one size is settled for the whole song, the longer
    one unless the beats between are heard in most of it, and the best row of beats of that size is drawn through the song. → beats, or None
    where the steps are even as they are: a few odd ones are no matter, but `row_of` in a row at half the size are a stretch counted twice as fast.
    """
    step = np.diff(found)
    near = lambda s: np.abs(step / s - 1) < off
    s = max(step, key=lambda x: (near(x).sum() * 1.0, x))
    if ((~near(s) * step).sum() < few * step.sum() and longest(near(s / 2)) < row_of) or not 0.2 < s < 2.0:
        return None
    s = float(np.median(step[near(s)]))
    p = 1 / (1 + np.exp(-logit))
    span = (found[0], found[-1])

    def row(s):
        """Dynamic programming: beats where the network hears them, steps close to s."""
        n = len(p)
        lag = np.arange(max(1, int(0.8 * 50 * s)), int(1.25 * 50 * s) + 2)
        cost = 8 * np.log(lag / (50 * s)) ** 2 / 0.05
        best, back = p.copy(), np.full(n, -1)
        for t in range(lag[0], n):
            k = lag[lag <= t]
            v = best[t - k] - cost[:len(k)]
            i = int(v.argmax())
            if v[i] > 0:
                best[t] += v[i]
                back[t] = t - k[i]
        t = max(0, n - int(1.5 * 50 * s)) + int(best[-int(1.5 * 50 * s):].argmax())
        out = []
        while t >= 0:
            out.append(t)
            t = int(back[t])
        b = np.array(out[::-1])
        return b[(b / 50 > span[0] - s / 2) & (b / 50 < span[1] + s / 2)]

    heard = lambda b: float(np.mean([p[max(0, i - 2):i + 3].max() > 0.5 for i in b])) if len(b) else 0.0
    ways = [x for x in (s / 2, s, 2 * s) if 0.27 <= x <= 1.1]
    rows = [(x, row(x)) for x in ways]
    # The shortest step whose beats are heard nearly all the time; a longer one's always are.
    for x, b in rows:
        if heard(b) >= (half if x != ways[-1] else 0):
            return b / 50
    return None


def bars(q, sizes=(4, 3, 6), slip=5.0):
    """
    Which beats begin a bar. `q`: for each beat how likely it does (a logit). For each size of bar, the best way to count through the song, where
    losing count (a bar cut short or long) costs `slip`; then the size that goes best. → (size, first beats, sure): `sure` weighs how many
    of its bars were heard to begin there against how many beginnings were heard elsewhere.
    """
    q = np.clip(q, -4, 4)
    yes, no = -np.log1p(np.exp(-q)), -np.log1p(np.exp(q))
    best = None
    for size in sizes:
        score = np.zeros(size)
        back = []
        for i in range(len(q)):
            if i:
                go, top = np.roll(score, 1), int(score.argmax())
                lost = go < score[top] - slip
                back.append(np.where(lost, top, (np.arange(size) - 1) % size))
                score = np.where(lost, score[top] - slip, go)
            score = score + np.where(np.arange(size) == 0, yes[i], no[i])
        at = int(score.argmax())
        way = [at]
        for b in reversed(back):
            way.append(int(b[way[-1]]))
        first = [i for i, x in enumerate(way[::-1]) if x == 0]
        if best is None or score.max() > best[0] + 1e-9:
            heard = q > 0
            sure = 2 * heard[first].sum() / max(1, len(first) + heard.sum())
            best = (float(score.max()), size, first, float(sure))
    return best[1:]


def pulse(logits, seconds):
    """
    → {'beats': times, 'first': index of the beats that begin a bar, 'size': beats a bar, 'sure': 0 to 1, 'bpm'}, or None where the sound has no
    pulse to go by.
    """
    found = peaks(logits[:, 0])
    if len(found) < 8:
        return None
    b = one_step(logits[:, 0], found)
    b = steady(found) if b is None or len(b) < 8 else b
    span = min(8, len(b) - 1)
    step = float(np.median((b[span:] - b[:-span]) / span))
    pad = np.pad(logits[:, 1], 3, mode='edge')
    at = np.clip(np.round(b * 50).astype(int), 0, len(logits) - 1)
    size, first, sure = bars(np.max(np.stack([pad[at + k] for k in range(7)]), 0))
    return {'beats': b, 'bpm': 60 / step, 'first': first, 'size': size, 'sure': round(sure, 2)}
