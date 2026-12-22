# Video to tab

Guitar video in, tab out, with no large model in the loop. An experiment on branch `video-tabs`.

Reference work: GPT-6.3 Astra transcribed five clips by building signal-processing charts and frame contact sheets and then
reading them itself. Asked how (2026-12-22), it put pitch at ~80 % computed audio, string choice at ~60 % video frames
and ~25 % playability, and the final notes were typed in by hand. So the parts to replace are the reading and the
stitching, not the measuring.

    uv sync
    uv run python tab.py clip.mp4            # data/tab/clip/tab.json and tab.txt
    uv run python show.py <clip> clip.mp4    # the clip with Astra's tab and this one scrolling underneath

## How it works

1. **Split.** The Rust splitter (`~/htdemucs-rs`, megaguitar) takes the guitar out of the mix.
2. **Hear** (`video_tabs/ear.py`, `models/ear-a2.onnx`, 1.5 MB). A small CNN trained only on generated guitar says which
   notes start when. Details and tables: `docs-audio.md`.
3. **Shots** (`views.py`). Cuts are found and shots from the same camera put together.
4. **Neck** (`neck.py`). Fret wires make a ladder whose rungs get closer; the best ladder near the line between the hands is
   the neck. A neck is a flat board, so a homography follows it through the clip: first against one frame, then twice
   against the average of the best frames, where the hand has moved out of the way.
5. **Frets** (`frets.py`). The strip is levelled, zoomed and flattened, and the fret law x(n) fitted to the wires. Which wire
   is number one comes from the wires, the inlays (3 5 7 9 12 15...) and how playable the heard notes would be.
6. **Hand** (`eye.py`, `native/hands.swift`). Apple's Vision finds finger joints; where it fails, skin over the neck does.
7. **Finger** (`finger.py`). The cheapest way a hand could play the notes, given where it was seen.

Only 2 is trained. Steps 1 and 6 need this Mac (Metal, Vision), so today it runs where the song runner runs.

## Scores

`uv run python e2e.py` : F1 against Astra's tabs, 80 ms, right pitch (`notes`) and right string and fret too (`tab`).

| clip | notes | tab, sound only | tab, with video |
|---|---|---|---|
| killshot | .79 | .13 | .59 |
| reflections | .80 | .05 | .72 |
| zeher_yt | .83 | .15 | .71 |
| zeher_ig | .90 | .35 | .86 |
| **mean** | **.83** | **.17** | **.72** |

These use saved looks at the video. `tab.py` from the raw video, just before the ear learnt to name bends and pull-offs,
gave .82 notes and .70 tab (.67 .67 .70 .77). Single clips move by about .1 between versions; trust the mean.

Read them with care. Astra's tabs are an opinion, not truth. The video code was developed while looking at these same four
clips. Avivi was not used to develop it until its fret numbers were checked by eye: they are right from both cameras, but
its two layered guitars are only half heard (notes .54 / .51, tab .50 / .48). The ear never saw the zeher or avivi clips
while its settings were chosen.

Weakest link: which fret is number one. The right answer often wins by a small margin (killshot, reflections).
On killshot the reading differs from Astra's by about two frets before the camera angle is allowed for.

## References, never mixed up

- `gtNN`: Guitar-TECHS player 3, per-string MIDI pickup. Truth.
- `killshot, reflections, zeher_*, avivi_*`: Astra's tabs. A strong opinion, with weak spots it listed itself.

`uv run python prepare.py` collects them into data/ from this Mac (not committed: other people's recordings).

## Tools

`redo.py <clip>` looks at a clip again, `numbering.py <clip>` ranks fret numberings, `handerr.py` compares seen hand and
reference frets, `who.py <clip> <seconds...>` draws frames with the fret grid, `why.py` says where the tab loses points.
