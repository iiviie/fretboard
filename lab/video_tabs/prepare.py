"""Collect the evaluation set into data/ (never committed: other people's recordings).

astra/<clip>: audio from the video + Astra's tab as a reference (an opinion, not truth)
truth/<n>_{di,amp,mix}: Guitar-TECHS player 3, per-string MIDI as truth; mix = with a real band behind it
"""
import json, subprocess, sys, zipfile, glob
from pathlib import Path
import mido
from video_tabs.notes import DATA, NAMES, OPEN, note, save

W = Path.home() / "Documents/Codex/2026-12-18/hey-can-you-give-me-the/work"
CLIPS = {"zeher_yt": "0.mp4", "zeher_ig": "1.mp4", "killshot": "kill.mp4", "reflections": "mx.mp4", "avivi": "av.mp4"}


def seq(notes, end):
    notes = sorted(notes, key=lambda n: n["t"])
    out = []
    for i, n in enumerate(notes):
        nxt = notes[i + 1]["t"] if i + 1 < len(notes) else end
        s = NAMES.index(n["s"])
        out.append(note(n["t"], n.get("off") or nxt, s, n["f"], sym=n["sym"]))
        x = n.get("extra")
        if x:
            out.append(note(x["t"], x["off"], NAMES.index(x["s"]), x["f"], sym=x["sym"]))
    return out


def astra():
    import re
    flat = lambda rows: [n for r in rows for n in r["notes"]]
    t = json.loads((W / "tabs.json").read_text())
    k = json.loads((W / "kill.json").read_text())[0]
    refs = {"zeher_yt": seq(flat(t[0]["rows"]), t[0]["end"]), "zeher_ig": seq(flat(t[1]["rows"]), t[1]["end"]),
            "killshot": seq(flat(k["rows"]), k["end"]), "reflections": seq(flat(json.loads((W / "mxtabs.json").read_text())), 37)}
    for i, part in enumerate(json.loads((W / "avtab.json").read_text())):
        refs[f"avivi_g{i+1}"] = [note(e["t"], e["off"], NAMES.index(s), int(re.search(r"\d+", f)[0]), sym=f, pm=e["pm"])
                                 for e in part for s, f in e["tab"].items()]
    for name, r in refs.items():
        save(DATA / "ref" / f"{name}.json", r, source="astra")
        print(name, len(r))
    (DATA / "audio").mkdir(parents=True, exist_ok=True)
    for name, f in CLIPS.items():
        out = DATA / "audio" / f"{name}.wav"
        if not out.exists():
            subprocess.run(["ffmpeg", "-v", "error", "-i", str(W / f), "-vn", "-ar", "44100", "-ac", "2", str(out)], check=True)


# Constant label lag per take, measured by lag.py (tracker onsets against labels; pitch and rate offsets were 0 and 1).
LAG = {1: .07, 2: .15, 3: .02, 4: .01, 5: .06, 6: .05, 7: .02, 8: .05, 9: .10, 10: .02, 11: .02, 12: .10}


def tidy(notes, lag):
    """Shift by the lag and undo the converter's chopping: a bend or slide arrives as a chain of semitone notes with
    no gap, so a link shorter than 70 ms that runs straight into the next note of its string isn't a note."""
    out = []
    for s in range(6):
        ns = sorted((n for n in notes if n["string"] == s), key=lambda n: n["t"])
        for i, n in enumerate(ns):
            nx = ns[i + 1] if i + 1 < len(ns) else None
            if nx and n["off"] - n["t"] < .07 and nx["t"] - n["off"] < .02 and abs(nx["fret"] - n["fret"]) <= 2:
                nx["t"] = n["t"] if abs(nx["fret"] - n["fret"]) <= 1 else nx["t"]
                continue
            out.append(n)
    for n in out: n["t"] += lag; n["off"] += lag
    return sorted(out, key=lambda n: n["t"])


def truth():
    z = zipfile.ZipFile(Path.home() / "datasets/guitar-techs/P3_music.zip")
    mixes = {}
    for m in glob.glob(str(Path.home() / "datasets/r4/gtechs/*/meta.json")):
        mixes[json.loads(Path(m).read_text())["guitar_files"][0][7:9]] = Path(m).parent / "mixture.wav"
    for n in range(1, 13):
        k = f"{n:02d}"
        mid = mido.MidiFile(file=z.open(f"P3_music/midi/midi_{k}.mid"))
        tempo = [m.tempo for t in mid.tracks for m in t if m.type == "set_tempo"]
        assert len(set(tempo)) <= 1
        sec = lambda x: mido.tick2second(x, mid.ticks_per_beat, tempo[0] if tempo else 500000)
        notes = []
        for tr in mid.tracks:
            if tr.name not in list(NAMES): continue
            s, now, on = NAMES.index(tr.name), 0, {}
            for m in tr:
                now += m.time
                if m.type == "note_on" and m.velocity > 0: on[m.note] = (now, m.velocity)
                elif m.type in ("note_off", "note_on") and m.note in on:
                    a, v = on.pop(m.note)
                    # the hexaphonic pickup's converter emits ghosts: very soft or very short blips
                    if v >= 25 and sec(now - a) >= 0.04 and m.note >= OPEN[s]:
                        notes.append(note(sec(a), sec(now), s, m.note - OPEN[s], vel=v))
        notes = tidy(notes, LAG[n])
        save(DATA / "ref" / f"gt{k}.json", notes, source="guitar-techs")
        for kind, src in (("di", "directinput"), ("amp", "micamp")):
            p = DATA / "audio" / f"gt{k}_{kind}.wav"
            if not p.exists(): p.write_bytes(z.read(f"P3_music/audio/{src}/{src}_{k}.wav"))
        if k in mixes:
            p = DATA / "audio" / f"gt{k}_mix.wav"
            if not p.exists(): p.symlink_to(mixes[k])
        print("gt" + k, len(notes), "mix" if k in mixes else "")


if __name__ == "__main__":
    astra(); truth()
