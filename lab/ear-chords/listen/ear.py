"""What the ear is given, a half beat at a time, and how it says which chord that sounds like."""
import numpy as np

NOTES, LOWS = 84, 48


def by_slot(full, low, edge):
    """
    [slots, 2, 84]: how loud each note is in the harmony, and in the bass alone (its 48 lowest; the harmony's own where there is no bass part), the mean
    over the slot. Every moment counts by its shape, not its loudness: divided by its loudest note, but for moments that are nearly silent.
    edge: slots + 1 borders in frames.
    """
    n = full.shape[1]
    e = np.clip(np.round(edge).astype(int), 0, n)
    a, b = e[:-1], np.maximum(e[1:], np.minimum(e[:-1] + 1, n))
    a = np.minimum(a, b - 1)
    out = np.zeros((len(a), 2, NOTES), np.float32)
    for k, X in enumerate((full, low if low is not None else full[:LOWS])):
        X = X.astype(np.float32)
        top = X.max(0)
        Y = X / (top + .03 * np.percentile(top, 95) + 1e-9)
        c = np.concatenate([np.zeros((len(Y), 1)), np.cumsum(Y, 1, dtype=np.float64)], 1)
        out[:, k, :len(Y)] = ((c[:, b] - c[:, a]) / (b - a)).T
    return out
