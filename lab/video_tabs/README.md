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
2. **Hear** (two panned guitars are separated first, `pan.py`; `video_tabs/ear.py`, `models/ear-b1.onnx`, 1.5 MB). A small CNN trained only on generated guitar says which
   notes start when. basic-pitch (Apache-2.0) has a say where it hears the guitar. Details: `docs-audio.md`.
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
| killshot | .91 | .28 | .83 |
| reflections | .87 | .05 | .81 |
| zeher_yt | .86 | .13 | .78 |
| zeher_ig | .89 | .28 | .85 |
| **mean** | **.88** | **.18** | **.82** |
| avivi, guitar 1 (`av.py`) | .71 | | .71 |
| avivi, guitar 2 | .67 | | .66 |

`tab.py` from the raw videos gives the same scores. Two to five and a half minutes a clip with three running at once.
`tab.json` says `frets_unsure` when the winning numbering's margin is under .1 (killshot, reflections; both came out right).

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

### Third round (2026-12-22)

- **Two guitars panned apart** (`pan.py`) are told from one by how much loud sound sits to one side, separated with the leak
  measured from the recording, and written as two tabs (`guitar: left / right`). avivi tab .63 / .58 -> .71 / .66. The picture
  cannot say whose hand it shows (both play in one place there), so both use it.
- **basic-pitch joins the ear** where it hears the guitar at all: notes .86 -> .88, tab .80 -> .82. zeher_yt lost .01.
- **Retraining on held notes** halved false repeats and lost notes in separated stems: not adopted. See `docs-audio.md`.

Read them with care. Astra's tabs are an opinion, not truth. The video code was developed while looking at these same four
clips. Avivi was not used to develop it until its fret numbers were checked by eye: they are right from both cameras, but
about four in ten of its notes are still missed. The stereo split and the basic-pitch rule were drawn with it in view.
The ear's settings were chosen without the zeher
or avivi clips, but its second round of training data aimed at weaknesses first seen on them.

Weakest link now: the notes. A perfect hand position would not score higher than the one seen.

### Fourth round (2026-12-23): hearing is not the problem, judging is

- **85-99 % of the missed notes were already heard**, below the bar (`exp_cands.py`). What is missing is the judgement which faint
  notes are real. Everything in this round is about that.
- **The splitter as a critic.** Put a generated guitar into a band and split it again: our waveguide strings were erased (-54 to
  -73 dB), so the ear had been trained on something that is not a guitar. Real recorded notes playing generated riffs
  (`video_tabs/sampler.py`) and real players through random amps (`real.py`) survive. Training takes now come from those, part of
  them really split (`make_split.py`), most just amped (`make_amped.py`, an hour of labelled audio in 28 s).
- **Riffs correct themselves** (`video_tabs/riff.py`). Find the pulse, lay the clip on it, judge every note together with the same
  cell of the passages most like it, repeat four times. No model: avivi guitar 1 .68 -> .79. Where nothing repeats, nothing moves.
- **Stacked bars make cheap models good** (`bars.py`, `handover.py`). Nine blind clips, text only, one run each:

  | finishes the draft (.801) | flat list of notes | bars stacked, repeats in columns | about, per clip |
  |---|---|---|---|
  | Haiku 5.5 | .802 | .823 | $0.006 |
  | Sonnet 5.6 | .816 | .826 | $0.02 |
  | Opus 5.6 | .825 | .834 | $0.08 |

  Most of the gain is on avivi, whose reference Astra also wrote by reasoning about the riff; on the four clips with exact truth it
  is +.006 (Haiku) to +.009 (Opus). Guards on the evidence don't help: the models' own judgement is better.
- **It knows when it is unsure** (`exp_sure.py`): its own expectation ranks the clips as their true scores do (rank correlation
  .78), and of the notes it believes at .9 or more 94 % are right. Only the rest needs a second opinion.
- **An exam** (`make_exam.py`, `ladder.py --exam`): EGSet12, exact labels, never trained or tuned on, through an amp chain used
  nowhere else, a reel's backing, AAC and the splitter. Last round's pipeline: clean .93, crunch .75, high gain .65, mean .78.
  The big ear (Kong's network, Riley's guitar weights, `video_tabs/big.py`) helped on Astra's clips and *lost* here (.70)
  before it was trained on distortion: a warning about judging by Astra's clips alone.
- **Strings from sound** (`exp_string.py`): Guitab hears the right string for .60-.69 of the notes, the hand's logic alone .45-.59, our own
  small listener (`strings.py`) .51. With a hand in view the camera is far better (.93), so this is for clips without one.
- Astra's `reflections` tab leaves out notes that come back identically in both passes with all listeners sure, so that clip
  has a ceiling below 1.

## References, never mixed up

- `gtNN`: Guitar-TECHS player 3, per-string MIDI pickup. Truth.
- `killshot, reflections, zeher_*, avivi_*`: Astra's tabs. A strong opinion, with weak spots it listed itself.

`uv run python prepare.py` collects them into data/ from this Mac (not committed: other people's recordings).

## Tools

`redo.py <clip>` looks at a clip again, `numbering.py <clip>` ranks fret numberings, `handerr.py` compares seen hand and
reference frets, `who.py <clip> <seconds...>` draws frames with the fret grid, `why.py` says where the tab loses points.
