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
2. **Hear** (`video_tabs/ear.py`, `models/ear-b1.onnx`, 1.5 MB). A small CNN trained only on generated guitar says which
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
| killshot | .86 | .18 | .80 |
| reflections | .84 | .04 | .80 |
| zeher_yt | .87 | .03 | .80 |
| zeher_ig | .87 | .64 | .82 |
| **mean** | **.86** | **.22** | **.80** |

These use saved looks at the video. `tab.py` from the raw video: .86 notes and .80 tab (.80 .79 .80 .80); it was .66 before
the round below. `tab.json` says `frets_unsure` when the winning numbering's margin is under .1 (killshot, reflections; both
came out right).

### What was blocking it (2026-12-22, second round)

Found by handing the pipeline the right answer for one step at a time (`exp_budget.py`: numbering .79, notes .78, both .88).

- **Hands were not found.** The detector was shown brightened, badly framed pictures. Whole-hand crops of the untouched
  picture (`fingers.py`): zeher_ig 42 % -> 100 % of the sampled frames in a side test.
- **The tracker slipped a fret** on reflections in about a quarter of the frames, and slipped back. `neck.unslip` tries each
  frame shifted along the neck and lets nut, inlays and body decide.
- **Inlays were drowned** by strings and wire shadows. A dot is neither a row nor a column: take both away first.
- **Fingertips only, 12 mm above the board.** Knuckles blurred the reading; one height fits the camera geometry of the clips.

Tried and dropped: string from the fingertip (the detector guesses curled tips, several strings off); telling a repeated
pick by its burst (a coin flip); kimmega stems (a tie with megaguitar); dropping weak notes out of the hand's reach (loses as
many right notes). Stricter re-picks look better against Astra's tabs but worse against true notes, so they stay mild.

Next: avivi's two guitars are panned. Splitting them by stereo as Astra did (L - .35 R) gives notes .64 -> .73 and
.58 -> .66 (`exp_pan.py`). Not in `tab.py` yet.

Read them with care. Astra's tabs are an opinion, not truth. The video code was developed while looking at these same four
clips. Avivi was not used to develop it until its fret numbers were checked by eye: they are right from both cameras, but
its two layered guitars are only partly heard (notes .64 / .58, tab .63 / .58). The ear's settings were chosen without the zeher
or avivi clips, but its second round of training data aimed at weaknesses first seen on them.

Weakest link now: the notes. A perfect hand position would not score higher than the one seen.

## References, never mixed up

- `gtNN`: Guitar-TECHS player 3, per-string MIDI pickup. Truth.
- `killshot, reflections, zeher_*, avivi_*`: Astra's tabs. A strong opinion, with weak spots it listed itself.

`uv run python prepare.py` collects them into data/ from this Mac (not committed: other people's recordings).

## Tools

`redo.py <clip>` looks at a clip again, `numbering.py <clip>` ranks fret numberings, `handerr.py` compares seen hand and
reference frets, `who.py <clip> <seconds...>` draws frames with the fret grid, `why.py` says where the tab loses points.
