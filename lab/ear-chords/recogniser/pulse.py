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


def pulse(logits, seconds):
    """
    → {'beats': times, 'first': index of the beats that begin a bar, 'size': beats a bar or None, 'sure': share of bars of that size, 'bpm'},
    or None where the sound has no pulse to go by.
    """
    found = peaks(logits[:, 0])
    if len(found) < 8:
        return None
    b = steady(found)
    span = min(8, len(b) - 1)
    step = float(np.median((b[span:] - b[:-span]) / span))
    downs = peaks(logits[:, 1])
    at = np.unique([int(np.argmin(np.abs(b - d))) for d in downs]) if len(downs) else np.array([], int)
    out = {'beats': b, 'bpm': 60 / step, 'first': [], 'size': None, 'sure': 0.0}
    if len(at) >= 4:
        gaps = np.diff(at)
        sizes = [int(g) for g in gaps if 2 <= g <= 7]
        if sizes:
            size = max(set(sizes), key=sizes.count)
            if size == 2 and sizes.count(4) > 0.5 * sizes.count(2):
                size = 4
            sure = sizes.count(size) / len(gaps)
            # The bars it is sure of, and those between and around them counted out in the same size.
            first = list(at)
            full = [first[0]]
            for x in first[1:]:
                g = x - full[-1]
                if g < size and g < 0.75 * size:  # a stray one inside a bar
                    continue
                n = int(round(g / size))
                if n >= 2 and g % size == 0:
                    full += [full[-1] + size * k for k in range(1, n)]
                full.append(int(x))
            full = list(range(full[0] - size, -1, -size))[::-1] + [int(x) for x in full] + list(range(full[-1] + size, len(b), size))
            out.update(first=full, size=size, sure=round(sure, 2))
    return out
