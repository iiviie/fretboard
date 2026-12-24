"""Is this guitar tuned down? Only on proof: notes that keep coming below the low E. Who tunes down to reach a low note plays it open, so the lowest note that keeps coming is the open string:
Eb means all six strings half a step down (right on 16 of 16 re-tuned pieces that play low enough, most never do), D is taken for drop D (right on 31 of 34; a whole step down for all sounds the same to this rule, and the fingering cannot tell them apart either: exp_tuning.py).
Without such notes the ear cannot know, and the hand only suspects it (exp_tune_hand.py: one semitone told apart on 84 % of clips): standard is taken, and the tab says so. The ears hear nothing below D."""
import numpy as np
from .notes import OPEN
KNOWN = {39: ("half a step down (Eb Ab Db Gb Bb eb)", (-1,) * 6), 38: ("drop D (D A D G B e)", (0, 0, 0, 0, 0, -2))}
FEW, SHARE = 6, .08                                  # a bass that leaks into the track gives less: 8 of 181 notes in one take of player 3 with a band, 7 of 469 in one reel; the one reel known to be tuned down gives 16 of 123


def guess(notes):
    """(name, semitones per string high e first); (None, zeros) for standard. The notes of all guitars heard together"""
    low = sorted(n["midi"] for n in notes if n["midi"] < min(OPEN))
    return KNOWN.get(low[len(low) // 10], KNOWN[38]) if len(low) >= max(FEW, SHARE * len(notes)) else (None, (0,) * 6)


def voice(notes, tune):
    """our own model knows standard tuning only: a string that has the pitch now and had it not then is neither favoured nor ruled out"""
    for n in notes:
        if n.get("voice") is None: continue
        v = np.array(n["voice"], float); new = [s for s in range(6) if OPEN[s] + tune[s] <= n["midi"] < OPEN[s]]; v[new] = np.maximum(v[new], v.max()); n["voice"] = v
