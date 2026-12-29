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
    b = steady(found)
    span = min(8, len(b) - 1)
    step = float(np.median((b[span:] - b[:-span]) / span))
    pad = np.pad(logits[:, 1], 3, mode='edge')
    at = np.clip(np.round(b * 50).astype(int), 0, len(logits) - 1)
    size, first, sure = bars(np.max(np.stack([pad[at + k] for k in range(7)]), 0))
    return {'beats': b, 'bpm': 60 / step, 'first': first, 'size': size, 'sure': round(sure, 2)}
