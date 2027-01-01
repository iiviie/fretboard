"""
Where each line of a song's words (LRCLIB's) is sung on a recording, for songs whose words jump: another cut, a verse
left out, a chorus once more. Lines are placed in their order by what a recogniser heard in the voice part
(scripts/words_hear.py), by where the voice comes in, and by the times they have to each other: a run of lines keeps one
shift until the evidence for another is worth a jump. A line that isn't sung is left out, one sung again is said again,
and one that can't be placed surely is left out too. The words are read, never given back: only numbers come out.

in:  {"vocals": "…/vocals.flac", "heard": "heard.json", "lines": [{"start", "text"}, …]}
out: {"at": [[line, begins, ends, [when each of its words begins, …]], …] in the order they are sung, "sung": [lines placed], "left": {"line": "why"},
      "runs": [[first line, last line, shift, lines, heard], …], "score", "voiced": the share of the singing under the lines,
      "uneven": how far neighbours are off from the times they have to each other, the median,
      "timed": the share of the words whose own moment was heard}
With "versions": [lines, …] in place of "lines", a list of these.
"""
import json
import re
import subprocess
import sys
import unicodedata

import numpy as np

SR = 8000
HOP = 160  # 20 ms
DT = HOP / SR
STEP = 0.05  # of the shifts looked through
JUMP = 7.0  # what another shift costs, in the points below
UNSUNG = 2.0  # what a line left out costs
WORDS = 7.0  # a line of some length heard whole
ENTRY = 1.5  # the voice coming in clearly, for each 8 dB
GAP = 0.45
EDGE = 4  # lines at either end of a run that may be taken by the voice alone

# ---- words as they sound, whatever they are written in ----

CONS = dict(zip("कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहळ", "k k g g n c c j j n t t d d n t t d d n p f b b m y r l v s s s h l".split()))
VOWEL = dict(zip("अआइईउऊऋएऐओऔऑऍ", "a a i i u u r e e o o o e".split()))
SIGN = dict(zip("ािीुूृेैोौॉॅ", "a i i u u r e e o o o e".split()))
NUKTA = {"k": "k", "g": "g", "j": "j", "d": "r", "f": "f"}


def latin(s):
    """Devanagari in Latin letters, as it is said."""
    out = []
    s = unicodedata.normalize("NFD", s)
    for i, c in enumerate(s):
        nxt = s[i + 1 : i + 2]
        if c in CONS:
            out.append(CONS[c])
            after = s[i + 2 : i + 3] if nxt == "\u093c" else nxt
            if after and "\u0900" <= after <= "\u097f" and after not in SIGN and after != "\u094d":
                out.append("a")
        elif c == "\u093c" and out:
            k = len(out) - 1 - (out[-1] == "a")
            out[k] = NUKTA.get(out[k], out[k])
        elif c in VOWEL or c in SIGN:
            out.append(VOWEL.get(c) or SIGN[c])
        elif c in "\u0902\u0901":
            out.append("n")
        elif not "\u0900" <= c <= "\u097f":
            out.append(c)
    return "".join(out)


def fold(word):
    """A word's letters as far as a listener can tell them apart."""
    s = unicodedata.normalize("NFKD", latin(word).lower())
    s = re.sub(r"[^a-z]", "", s)
    for a, b in (("chh", "c"), ("ch", "c"), ("ph", "f"), ("sh", "s"), ("ck", "k"), ("ee", "i"), ("oo", "u"), ("w", "v"), ("z", "j"), ("q", "k"), ("x", "ks")):
        s = s.replace(a, b)
    s = re.sub(r"(?<=[kgjtdbp])h", "", s)
    return re.sub(r"(.)\1+", r"\1", s)


def size(text):
    """How many letters a line has to be sung; a sign of Chinese or Japanese is a syllable."""
    return sum(2 if "\u3040" <= c <= "\u9fff" or "\uac00" <= c <= "\ud7a3" else 1 for c in text if c.isalpha())


def same(a, b):
    """How alike two letters sound: 1 the same, below zero not."""
    v = "aeiouy"
    near = {frozenset(p) for p in ("td", "pb", "kg", "sj", "cj", "cs", "mn", "fv", "bv", "ck", "rl", "rd")}
    return 1.0 if a == b else 0.3 if a in v and b in v else 0.2 if frozenset((a, b)) in near else -0.7


ALPHA = "abcdefghijklmnopqrstuvwxyz"
SAME = np.array([[same(a, b) for b in ALPHA] for a in ALPHA])
code = lambda s: np.array([ord(c) - 97 for c in s], dtype=int)


def stream(words):
    """What was heard, letter by letter with times."""
    letters, t = [], []
    for w in sorted(words, key=lambda w: w["t"]):
        f = fold(w["w"])
        for i, c in enumerate(f):
            letters.append(c)
            t.append(w["t"] + (w["end"] - w["t"]) * i / len(f))
    return code("".join(letters)), np.array(t)


def heard_at(line, h, t):
    """Every place this line may have been heard at: (how much of it, when it began, when its last letter was)."""
    q = code(line)
    if not len(q) or not len(h):
        return []
    # A letter heard too many costs, and so does a silence inside the line.
    cost = np.concatenate([[0], np.cumsum(GAP + np.clip(np.diff(t) - 1.0, 0, 8) * 1.5)])
    d = np.zeros(len(h))
    start = np.full(len(h), np.nan)
    for i, c in enumerate(q):
        before = np.concatenate([[-GAP * i], d[:-1]])
        was = np.concatenate([[np.nan], start[:-1]])
        silence = np.concatenate([[0], np.diff(cost) - GAP])
        opened = np.isnan(was)
        hit = before + SAME[c][h] - np.where(opened, 0, silence)
        skip = d - GAP
        take = hit >= skip
        new = np.where(take, hit, skip)
        # (A line not heard from its first letter on began so many letters earlier.)
        new_start = np.where(take, np.where(opened, t - 0.07 * i, was), start)
        run = new + cost
        k = np.maximum.accumulate(np.where(run >= np.maximum.accumulate(run), np.arange(len(h)), 0))
        d, start = run[k] - cost, new_start[k]
    s = d / len(q)
    out = []
    for j in np.argsort(-s):
        if s[j] < 0.4 or len(out) >= 24:
            break
        if not np.isnan(start[j]) and all(abs(start[j] - o[1]) > 0.5 for o in out):
            out.append((float(s[j]), float(start[j]), float(t[j])))
    return out


# ---- the voice ----


class Voice:
    def __init__(self, path):
        pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
        self.hear(np.frombuffer(pcm, dtype=np.float32))

    def hear(self, x):
        n = len(x) // HOP
        db = 20 * np.log10(np.sqrt((x[: n * HOP].reshape(n, HOP) ** 2).mean(1)) + 1e-5)
        self.loud = np.percentile(db, 90)
        self.db = np.maximum(db, self.loud - 40)
        self.n = n
        self.seconds = n * DT
        k = int(round(0.25 / DT))
        total = np.concatenate([[0], np.cumsum(self.db)])
        i = np.arange(k, n - k)
        self.rise = np.zeros(n)
        self.rise[i] = (total[i + k] - 2 * total[i] + total[i - k]) / k
        self.on = self.db > self.loud - 22
        # (A breath is no pause.)
        self.sings = np.convolve(self.on, np.ones(15), "same") > 4
        self.many = np.concatenate([[0], np.cumsum(self.on)])

    def share(self, t, to):
        """How much of a stretch is sung."""
        a = np.clip((np.asarray(t) / DT).astype(int), 0, self.n)
        b = np.clip((np.asarray(to) / DT).astype(int), 0, self.n)
        return (self.many[b] - self.many[a]) / np.maximum(1, b - a)

    def entry(self, t0, reach, pull=1.5, also=None):
        """The clear entry nearest to a moment: (when, dB), or None."""
        a, b = max(0, int((t0 - reach) / DT)), min(self.n, int((t0 + reach) / DT) + 1)
        if a >= b:
            return None
        at = np.arange(a, b) * DT
        worth = np.clip(self.rise[a:b] / 6, 0, 2.5) - pull * np.abs(at - t0) / reach - (0 if also is None else np.minimum(1.5, np.abs(at - also)))
        k = a + int(np.argmax(worth))
        # (The rise is steepest where the voice is there; the top of the curve near it is the beginning.)
        lo, hi = max(0, k - 5), min(self.n, k + 6)
        k = lo + int(np.argmax(self.rise[lo:hi]))
        return (k * DT, float(self.rise[k])) if self.rise[k] >= 6 else None

    def until(self, t, limit):
        """When the singing that is on at `t` stops for a third of a second or more, or `limit`."""
        i, end = int(t / DT), min(self.n, int(limit / DT))
        last = i
        while i < end:
            if self.on[i]:
                last = i
            elif i - last > 0.35 / DT and last > int(t / DT) + 15:
                break
            i += 1
        return (last + 1) * DT


# ---- the words in a line ----


def begins(tokens, words, t, to):
    """When each of a line's words begins as one pass heard it between two moments: [(when, until) or None for each]."""
    h, whose = [], []
    for w in sorted(words, key=lambda w: w["t"]):
        if t <= w["t"] < to:
            f = fold(w["w"])
            h += f
            whose += [(w["t"] + (w["end"] - w["t"]) * i / len(f), w["end"]) for i in range(len(f))]
    q = [(k, i, c) for k, w in enumerate(tokens) for i, c in enumerate(w)]
    out = [None] * len(tokens)
    if not h or not q:
        return out
    n, m = len(q), len(h)
    S = np.zeros((n + 1, m + 1))
    for i in range(n + 1):
        for j in range(m + 1):
            if i and j:
                S[i, j] = max(S[i - 1, j - 1] + SAME[ord(q[i - 1][2]) - 97][ord(h[j - 1]) - 97], S[i - 1, j] - GAP, S[i, j - 1] - GAP)
            elif i or j:
                S[i, j] = -GAP * (i + j)
    met = {}
    i, j = n, m
    while i and j:
        good = SAME[ord(q[i - 1][2]) - 97][ord(h[j - 1]) - 97]
        if S[i, j] == S[i - 1, j - 1] + good:
            i, j = i - 1, j - 1
            if good > 0:
                met.setdefault(q[i][0], []).append((q[i][1], good, j))
        elif S[i, j] == S[i - 1, j] - GAP:
            i -= 1
        else:
            j -= 1
    for k, hits in met.items():
        at, _, j = min(hits)
        # (Its first letter or the one after has to be there, and most of it.)
        if at <= 1 and sum(g for _, g, _ in hits) >= 0.6 * len(tokens[k]):
            out[k] = (whose[j - at][0] if j >= at else whose[j][0], whose[max(x[2] for x in hits)][1])
    return out


def word_times(text, t, end, nxt, passes):
    """
    When each word of a line placed at `t` begins, and when the line ends. A word two passes heard at the same time is
    there; those between two such words share the time by their length. `nxt`: when the next line begins. The line goes
    on until its last word, if that was heard later than the voice seemed to stop.
    """
    words = text.split()
    tokens = [fold(w) for w in words]
    ways = [begins(tokens, p, t - 0.7, min(nxt - 0.1, t + 25)) for p in passes]
    sure = []
    for k in range(1, len(words)):
        got = [w[k] for w in ways if w[k]]
        mid = float(np.median([g[0] for g in got])) if got else 0
        near = [g for g in got if abs(g[0] - mid) <= 0.4]
        if len(near) >= min(2, len(passes)) and np.median([g[0] for g in near]) < nxt - 0.1:
            sure.append((k, float(np.median([g[0] for g in near])), float(np.median([g[1] for g in near]))))
    # The longest row of them that goes forward, each at least a bit after the one before.
    best = []
    for i, (k, at, _) in enumerate(sure):
        before = max((b for b, s in zip(best, sure) if at - s[1] >= 0.07 * (k - s[0])), key=len, default=[])
        best.append(before + [i] if at - t >= 0.07 * k else before)
    row = [sure[i] for i in max(best, key=len, default=[])]
    if row and row[-1][0] >= len(words) - 2:
        k, began, until = row[-1]
        end = max(end, min(max(until, began + 0.4), began + 2.5) if k == len(words) - 1 else began + 0.6)
    end = min(nxt, max(end, t + 0.4, row[-1][1] + 0.1 if row else 0))
    weight = [max(2, len(re.sub(r"\W", "", w))) for w in words]
    at = [0.0] * len(words)
    marks = [(0, t)] + [(k, a) for k, a, _ in row] + [(len(words), end)]
    for (a, ta), (b, tb) in zip(marks, marks[1:]):
        whole, done = sum(weight[a:b]), 0
        for k in range(a, b):
            at[k] = ta + (tb - ta) * done / whole
            done += weight[k]
    return [round(float(x), 2) for x in at], round(float(end), 2), len(row)


# ---- the lines in their order ----


def place(voice, passes, lines):
    """`lines`: [(number, start, folded text, how long it is)], by their starts."""
    starts = np.array([l[1] for l in lines])
    n = len(lines)
    gaps = np.append(np.diff(starts), 4.0)
    sizes = np.array([max(6, l[3]) for l in lines])
    usual = np.median(gaps / sizes)
    length = np.clip(np.minimum(gaps, 1.5 * usual * sizes), 0.5, 9)
    reach = max(voice.seconds, starts[-1])
    shifts = np.arange(-reach, reach + STEP / 2, STEP)
    each = [[heard_at(l[2], *p) for p in passes] for l in lines]
    found = [[c for of in ways for c in of] for ways in each]
    E = np.zeros((n, len(shifts)))
    for i, (_, s0, text, _) in enumerate(lines):
        t = s0 + shifts
        k = np.clip((t / DT).astype(int), 0, voice.n - 1)
        rise = np.clip(voice.rise[k] / 8, -1, 1.5)
        e = np.where(rise > 0, ENTRY * rise, 0.5 * rise)
        said = np.zeros((len(passes), len(shifts)))
        for p, of in enumerate(each[i]):
            for s, at, _ in of:
                # (A recogniser's times are half a second off, and seconds where a word is held: it says which line, the voice when.)
                a = (at - s0 + reach) / STEP
                lo, hi = max(0, int(a - 3 / STEP)), min(len(shifts), int(a + 3 / STEP) + 2)
                if lo < hi:
                    worth = WORDS * min(1, len(text) / 12) * (s - 0.35) / 0.65
                    far = np.abs(np.arange(lo, hi) - a) * STEP
                    said[p, lo:hi] = np.maximum(said[p, lo:hi], worth * (1 - np.clip(far - 0.5, 0, 2.5) / 2.5))
        # What one pass alone heard counts for less than what all did.
        e = e + (said.max(0) + said.mean(0)) / 2
        e = e - 4 * np.clip(0.45 - voice.share(t, t + length[i]), 0, 0.45) / 0.45 - 1.5 * (voice.share(t, t + 0.4) < 0.5)
        e[(t < -0.3) | (t > voice.seconds - 0.5)] = -1e9
        E[i] = e
    # V[i]: the best way to have placed lines up to i, this one at each shift; those between two placed ones left out.
    V = np.full_like(E, -1e9)
    came = np.full(E.shape, -1, dtype=int)
    came_s = np.zeros(E.shape, dtype=int)
    idx = np.arange(len(shifts))
    near = int(1.5 / STEP)
    for i in range(n):
        best = np.full(len(shifts), -UNSUNG * i)
        frm = np.full(len(shifts), -1)
        frm_s = np.zeros(len(shifts), dtype=int)
        for k in range(i - 1, -1, -1):
            lost = UNSUNG * (i - k - 1)
            # Another shift altogether: anywhere after the line before.
            top = np.maximum.accumulate(V[k])
            arg = np.maximum.accumulate(np.where(V[k] >= top, idx, 0))
            least = 0.5 * length[k]
            j = np.clip(idx + int(round((starts[i] - starts[k] - least) / STEP)), -1, len(shifts) - 1)
            ok = j >= 0
            cand = np.where(ok, V[k][arg[np.maximum(j, 0)]], -1e9) - JUMP - lost
            m = cand > best
            best[m], frm[m], frm_s[m] = cand[m], k, arg[np.maximum(j, 0)][m]
            if i - k > 14:
                continue
            for d in range(-near, near + 1):
                if starts[i] - starts[k] + d * STEP < max(0.3, min(0.5 * length[k], starts[i] - starts[k])):
                    continue
                pen = lost + (0 if d == 0 else 0.3 + 2.5 * abs(d) * STEP)
                a, b = max(0, d), min(len(shifts), len(shifts) + d)
                cand = V[k][a - d : b - d] - pen
                m = cand > best[a:b]
                if m.any():
                    w = idx[a:b][m]
                    best[w], frm[w], frm_s[w] = cand[m], k, w - d
        V[i] = E[i] + best
        came[i], came_s[i] = frm, frm_s
    ends = V.max(1) - UNSUNG * (n - 1 - np.arange(n))
    i = int(np.argmax(ends))
    score = float(ends[i])
    path, s = [], int(np.argmax(V[i]))
    while i >= 0:
        path.append((i, float(shifts[s])))
        i, s = int(came[i][s]), int(came_s[i][s])
    return path[::-1], found, length, score


def near_heard(found, t, reach=2.0):
    """What was heard of a line near a moment: (how much, when), the best of it."""
    return max(((s, at, to) for s, at, to in found if abs(at - t) <= reach), default=None)


def settle(voice, lines, path, found, length):
    """The lines' own moments from their runs, and which of them are sure."""
    runs = []
    for i, s in path:
        if runs and abs(runs[-1][-1][1] - s) <= 1.5 and i - runs[-1][-1][0] <= 14:
            runs[-1].append((i, s))
        else:
            runs.append([(i, s)])
    at, left, told = [], {}, []
    for r in runs:
        got = []
        for i, s in r:
            t0 = max(0.0, lines[i][1] + s)
            h = near_heard(found[i], t0)
            e = voice.entry(t0, 0.7, also=h and h[1])
            t = e[0] if e else (t0 if not h or abs(h[1] - t0) < 0.35 else (t0 + h[1]) / 2)
            got.append([i, t, h[0] if h else 0.0, e is not None, h[2] if h else None])
        clear = sum(1 for g in got if g[2] >= 0.55 and len(lines[g[0]][2]) >= 6)
        told.append([lines[r[0][0]][0], lines[r[-1][0]][0], round(float(np.median([s for _, s in r])), 2), len(r), clear])
        # A run stands on words heard: two lines of it at least, and a third of them (a lone line has to be heard well).
        sure = clear >= max(2, 0.3 * len(r)) or (len(r) == 1 and got[0][2] >= 0.75 and len(lines[r[0][0]][2]) >= 10)
        by = lambda some: any(g[2] >= 0.5 for g in some)
        # A line nobody heard may not be sung at all, unless the voice comes in for it right beside one that was; or it is
        # between such lines that kept their distance, and there is singing: then it can't be far off.
        good = [g[2] >= 0.5 or (g[3] and by(got[max(0, k - 2) : k + 3])) for k, g in enumerate(got)]
        # The first and last lines of a long run stand between no two others. What a recogniser misses there (singing that is soft, or
        # held) is sung all the same if the voice comes in at the very time they have, or goes on into it, and stays for as long as they take.
        edge = [False] * len(got)
        if clear >= 8 and clear >= 0.5 * len(r):
            first, last = (next(k for k in ks if good[k]) for ks in (range(len(got)), range(len(got) - 1, -1, -1)))
            for side in (range(first - 1, max(-1, first - 1 - EDGE), -1), range(last + 1, min(len(got), last + 1 + EDGE))):
                for k in side:
                    i, t, _, came, _ = got[k]
                    there = came or voice.share(max(0, t - 0.6), t + 0.4) >= 0.8
                    if not there or abs(r[k][1] - r[first][1]) > 0.5 and abs(r[k][1] - r[last][1]) > 0.5 or voice.share(t, t + length[i]) < 0.6:
                        break
                    edge[k] = True
        for k, (i, t, h, e, to) in enumerate(got):
            if not sure:
                left[lines[i][0]] = "its run isn't sure"
                continue
            between = 0 < k < len(got) - 1 and by(got[max(0, k - 4) : k]) and (good[k + 1] or by(got[k + 1 : k + 5])) and max(abs(r[k + d][1] - r[k][1]) for d in (-1, 1)) <= 0.5
            if not good[k] and not edge[k] and not (between and voice.share(t, t + length[i]) >= 0.5):
                left[lines[i][0]] = "not heard"
                continue
            at.append([i, t, to])
    return at, left, told


def again(voice, lines, passes, at, length):
    """Lines sung once more where no line stands: heard clearly by two passes, and the voice comes in there."""
    # (A line goes on until its last word, past a breath: one that ends as another does would be heard in it a second time.)
    ends = [(t, max(voice.until(t, t + 12), to if to and to < t + 12 else 0)) for _, t, to in at]
    out = []
    for i, l in enumerate(lines):
        if len(l[2]) < 8:
            continue
        for s, t, to in (c for p in passes for c in heard_at(l[2], *p)):
            e = voice.entry(t, 1.0)
            if s < 0.75 or not e or any(a - 0.6 * length[i] < e[0] < b - 0.1 for a, b in ends):
                continue
            # (Nobody sings a line again before it is over: that is the same singing.)
            if any(j == i and abs(a - e[0]) < length[i] for j, a, _ in at):
                continue
            by = sum(any(s2 >= 0.6 and abs(t2 - e[0]) <= 1.2 for s2, t2, _ in heard_at(l[2], *p)) for p in passes)
            if by >= min(2, len(passes)) and voice.share(e[0], e[0] + length[i] / 2) >= 0.6:
                out.append((s, len(l[2]), i, e[0], to))
    got = []
    for _, _, i, t, to in sorted(out, reverse=True):
        if all(abs(t - g[1]) > 0.8 * max(length[i], length[g[0]]) for g in got):
            got.append([i, t, to])
    return got


def run(ask, voice=None):
    voice = voice or Voice(ask["vocals"])
    heard = ask["heard"] if isinstance(ask["heard"], dict) else json.load(open(ask["heard"]))
    # (What is heard where nobody sings was made up by the recogniser.)
    passes = [stream([w for w in p if voice.share(w["t"] - 0.1, w["end"] + 0.1) >= 0.25]) for p in heard["passes"]]
    lines = sorted(((i, l["start"], "".join(fold(w) for w in l["text"].split()), size(l["text"])) for i, l in enumerate(ask["lines"])), key=lambda l: l[1])
    # (A line in a writing that isn't read here, one in Japanese in an English song say, goes by its neighbours and the voice.)
    lines = [l for l in lines if l[3]]
    if sum(1 for l in lines if l[2]) < 2:
        return {"at": [], "sung": [], "again": [], "left": {}, "runs": [], "score": 0.0, "voiced": 0.0, "uneven": 0.0}
    path, found, length, score = place(voice, passes, lines)
    at, left, runs = settle(voice, lines, path, found, length)
    extra = again(voice, lines, passes, at, length)
    placed = {i for i, *_ in at}
    for i, l in enumerate(lines):
        if i not in placed:
            left.setdefault(l[0], "not sung, as far as can be heard")
    at = sorted(at + extra, key=lambda a: a[1])
    out = []
    for k, (i, t, to) in enumerate(at):
        nxt = at[k + 1][1] if k + 1 < len(at) else voice.seconds
        if out and t - out[-1][1] < 0.3:
            continue
        # (Singing that stops for a breath goes on: not before the line's last word was heard, or it could all be sung.)
        end = max(voice.until(t, min(nxt, t + 12)), t + 0.05 * lines[i][3], to if to and to < t + 12 else 0)
        out.append([lines[i][0], round(t, 2), round(max(min(nxt, t + 0.4), min(nxt, end)), 2)])
    said = [[w for w in p if voice.share(w["t"] - 0.1, w["end"] + 0.1) >= 0.25] for p in heard["passes"]]
    timed = 0
    for k, line in enumerate(out):
        text = ask["lines"][line[0]]["text"]
        times, line[2], sure = word_times(text, line[1], line[2], out[k + 1][1] if k + 1 < len(out) else voice.seconds, said)
        line.append(times)
        timed += sure + 1
    cover = np.zeros(voice.n, bool)
    for _, a, b, _ in out:
        cover[int(a / DT) : int(b / DT)] = True
    return {
        "at": out,
        "sung": sorted({a[0] for a in out}),
        "again": [[lines[i][0], round(t, 2)] for i, t, _ in extra],
        "left": left,
        "runs": runs,
        "score": round(score / len(lines), 2),
        "uneven": round(float(np.median(np.abs(np.diff([t - lines[i][1] for i, t, _ in at])))), 2) if len(at) > 2 else 0.0,
        "timed": round(timed / max(1, sum(len(a[3]) for a in out)), 2),
        "voiced": round(float((cover & voice.on).sum() / max(1, voice.on.sum())), 2),
    }


def main(ask):
    """One version of the words ("lines"), or several ("versions"): then a list."""
    if "versions" not in ask:
        return run(ask)
    voice = Voice(ask["vocals"])
    return [run({**ask, "lines": v}, voice) for v in ask["versions"]]


if __name__ == "__main__":
    json.dump(main(json.load(sys.stdin)), sys.stdout)
