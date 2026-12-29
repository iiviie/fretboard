"""A small reader of MIDI files: notes in seconds with their part's name, programme and drums, the sustain pedal held, bends told, tempo and metre."""
import struct


def var(b, i):
    n = 0
    while True:
        n = n << 7 | b[i] & 127
        i += 1
        if b[i - 1] < 128:
            return n, i


def events(b):
    """(tick, status, data) of one track."""
    i, t, run, out = 0, 0, None, []
    while i < len(b):
        d, i = var(b, i)
        t += d
        if b[i] & 128:
            run = b[i]
            i += 1
        if run == 0xFF:
            kind = b[i]
            n, i = var(b, i + 1)
            out.append((t, 0xFF, (kind, b[i:i + n])))
            i += n
        elif run in (0xF0, 0xF7):
            n, i = var(b, i)
            i += n
        else:
            n = 1 if run >> 4 in (0xC, 0xD) else 2
            out.append((t, run, tuple(b[i:i + n])))
            i += n
    return out


def read(path_or_bytes):
    """{'parts': [{'name','program','drums','notes': [(from, to, pitch, loudness)], 'bent': seconds of notes with a bend over a quarter tone}], 'tempos': [(s, bpm)], 'metres': [(s, n, d)], 'end'}"""
    b = path_or_bytes if isinstance(path_or_bytes, bytes) else open(path_or_bytes, 'rb').read()
    if b[:4] != b'MThd':
        raise ValueError('no MIDI')
    kind, count, div = struct.unpack('>HHH', b[8:14])
    if div & 0x8000 or not div or kind == 2:
        raise ValueError('a kind of MIDI not read here')
    i, tracks = 8 + struct.unpack('>I', b[4:8])[0], []
    while i + 8 <= len(b) and len(tracks) < count:
        n = struct.unpack('>I', b[i + 4:i + 8])[0]
        if b[i:i + 4] == b'MTrk':
            tracks.append(events(b[i + 8:i + 8 + n]))
        i += 8 + n
    tempo = sorted((t, int.from_bytes(d[1], 'big')) for tr in tracks for t, s, d in tr if s == 0xFF and d[0] == 0x51 and len(d[1]) == 3)
    if not tempo or tempo[0][0] > 0:
        tempo.insert(0, (0, 500000))
    marks, at = [], 0.0
    for k, (t, us) in enumerate(tempo):
        if k:
            at += (t - tempo[k - 1][0]) * tempo[k - 1][1] / div / 1e6
        marks.append((t, at, us))
    ticks = [m[0] for m in marks]
    from bisect import bisect_right

    def sec(t):
        m = marks[bisect_right(ticks, t) - 1]
        return m[1] + (t - m[0]) * m[2] / div / 1e6

    parts, last = {}, 0.0
    for k, tr in enumerate(tracks):
        name, prog, down, pedal, bend, held = '', {}, {}, {}, {}, {}
        for t, s, d in tr:
            if s == 0xFF:
                if d[0] == 3 and not name:
                    name = d[1].decode('latin-1').strip()
                continue
            ch, what = s & 15, s >> 4

            def stop(p, t):
                a, v, prg, bn = down.pop((ch, p))
                x = parts.setdefault((k, ch, prg), {'track': k, 'channel': ch, 'name': name, 'program': prg, 'drums': ch == 9, 'notes': [], 'bent': 0.0})
                if t > a:
                    x['notes'].append((sec(a), sec(t), p, v))
                    x['bent'] += (sec(t) - sec(a)) * (bn or abs(bend.get(ch, 0)) > .25)
            if what == 9 and d[1]:
                if (ch, d[0]) in down:
                    stop(d[0], t)
                held.get(ch, set()).discard(d[0])
                down[ch, d[0]] = (t, d[1], prog.get(ch, 0), abs(bend.get(ch, 0)) > .25)
            elif what == 8 or what == 9:
                if (ch, d[0]) in down:
                    if pedal.get(ch):
                        held.setdefault(ch, set()).add(d[0])
                    else:
                        stop(d[0], t)
            elif what == 0xB and d[0] == 64:
                pedal[ch] = d[1] >= 64
                if d[1] < 64:
                    for p in held.pop(ch, set()):
                        if (ch, p) in down:
                            stop(p, t)
            elif what == 0xB and d[0] in (120, 123):
                for c, p in [x for x in down if x[0] == ch]:
                    stop(p, t)
            elif what == 0xC:
                prog[ch] = d[0]
            elif what == 0xE:
                bend[ch] = ((d[0] | d[1] << 7) - 8192) / 4096
                if abs(bend[ch]) > .25:
                    for c, p in [x for x in down if x[0] == ch]:
                        down[c, p] = (*down[c, p][:3], True)
        if tr:
            for c, p in list(down):
                ch = c
                stop(p, tr[-1][0])
    out = [p for p in parts.values() if p['notes']]
    for p in out:
        p['notes'].sort()
        last = max(last, max(n[1] for n in p['notes']))
    metres = sorted((sec(t), d[1][0], 2 ** d[1][1]) for tr in tracks for t, s, d in tr if s == 0xFF and d[0] == 0x58 and len(d[1]) >= 2)
    return {'parts': out, 'tempos': [(a, 6e7 / us) for _, a, us in marks if us], 'metres': metres, 'end': last}
