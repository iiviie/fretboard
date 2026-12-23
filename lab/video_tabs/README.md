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

### Fourth round (2026-12-23): judging, and hearing through distortion

Two independent reviewers went through this round's data and scores; what they corrected is in here.

- **Many missed notes were heard, below the bar.** On the older clips 89 % of the missed notes are among the candidates at a bar of .08,
  38 % would be there by chance. On distorted guitar it is 72-77 % against 32-52 % by chance: there, about half of the misses really
  are not heard (`exp_cands.py`; the first version of this line had no chance level and said 85-99 %).
- **The splitter as a critic.** Put a generated guitar into a band and split it again: our waveguide strings were erased (-54 to
  -73 dB), so the ear had been trained on something that is not a guitar. Real recorded notes playing generated riffs
  (`video_tabs/sampler.py`) and real players through random amps (`real.py`) survive. Training takes now come from those, part of
  them really split (`make_split.py`), most just amped (`make_amped.py`, an hour of labelled audio in half a minute).
- **Stacked bars make cheap models good** (`bars.py`, `handover.py`). Eight blind clips, text only, one run each:

  | finishes the draft (.820) | flat list of notes | bars stacked, repeats in columns | about, per clip |
  |---|---|---|---|
  | Haiku 5.5 | .820 | .840 | $0.006 |
  | Sonnet 5.6 | .830 | .838 | $0.02 |
  | Opus 5.6 | .835 | .852 | $0.08 |

  Most of it is one clip, avivi, whose reference Astra wrote as a pattern pasted five times, which rewards reasoning about
  repeats. On the four clips with exact truth the bars give +.007 (Haiku), +.003 (Sonnet), +.010 (Opus): a few notes, one run.
  **On the exam, with exact labels** (12 clips, one per piece, the current pipeline's drafts, `finish.py`): draft .818, Haiku .826 (45 right
  changes, 14 wrong), Sonnet .822 (24/7), Opus .831 (54/10). So the gain is real but small, and Haiku gets more than half of it for about
  a fourteenth of the price.
- **Riffs that correct themselves** (`video_tabs/riff.py`) take that same clip from .68 to .79 without any model, for the same reason, and
  do nothing for exact clips (.872 -> .870). So it is off by default.
- **It knows when it is unsure** (`exp_sure.py`): its own expectation ranks the clips as their true scores do (rank correlation
  .78, and .98 on the exam), and of the notes it believes at .9 or more 94 % are right. The expected score itself is too high; only the
  order is usable.
- **An exam** (`make_exam.py`, `ladder.py score --exam`): EGSet12, exact labels, never trained or tuned on, every piece through three
  settings of an amp used nowhere else, over reels no training take uses, AAC and the splitter.

  | exam, notes F | clean | crunch | high gain | mean |
  |---|---|---|---|---|
  | last round's pipeline | .871 | .797 | .716 | .795 |
  | big ear untrained + the two others | .901 | .788 | .720 | .803 |
  | big ear b2 (trained here on the Mac) + the two others | .905 | .824 | .759 | **.829** |
  | both big ears from Colab + the two others | .892 | .835 | .781 | **.836** |
  | all five: with the retrained small ear and our own model | .914 | .866 | .813 | **.864** |
  | (our own model alone) | .908 | .871 | .823 | .868 |

  Same step on the dev clips: .795 -> .840, heavy distortion .46 -> .69; avivi with both guitars .64 -> .82 (heard, not guessed from
  the pattern). The mix is the best one on dev; killshot alone went down, .91 -> .83.
- **Real amps** (`egdb.py`, `train_gpu.py`, `colab/`): EGDB's 240 pieces through five real amps, trained on Colab's GPU. On the dev clips (other
  guitar, player and amps) the pipeline goes .840 -> .846 -> .856 after 0, 750 and 1500 steps; heavy distortion .69 -> .74. Its takes had never
  been through a splitter, which cost a little on split audio, so the same splitter now runs there too (`split_gpu.py`, over MUSDB18).
- **Two big ears.** A second one from weights that knew jazz guitar (Riley's guitar-fl) catches up in 1000 steps (.778 -> .863 on real amps). On dev
  the pipeline scores .853 with the first, .855 with the second, .860 with their mean; as listeners alone .818, .838, .847 (`together.py`).
  After 5000 steps each: .858, .858 and .862 together; only heavy distortion still moved (.742 -> .767). More steps on the same takes no longer
  pay, so the GPU went to our own model (`video_tabs/tabnet.py`).
  The mix is the best one on dev (.862). One with a lower bar and more weight on the big ears, (.3, .1, .6), is .857 there but .848 against .833 on the
  other test clips and .853 on the exam: the dev set is too small to tell such mixes apart, and picking by the exam would spoil it.
- **An honest gauge** (`expect` in `hear.py`, `data/sure2.py`): kept beliefs against all beliefs give the F the pipeline expects of itself; on 14 clips with
  known answers it is mostly within .05-.1 of the truth (rank correlation .85), too high on the worst ones.
- **Reels without labels** (`pair.py`, `bandalign.py`): two people playing one song are lined up by the band behind them. The Walls: .27 of the notes agree against
  .08 at wrong shifts; Reflections .18 against .02. The shift found from the notes alone is the band's within .05 s. They play different parts,
  so this shows that the notes are real, not how many are right.
- **All 98 reels** (sound only, `reels_hear.py`, `reels_table.py`): expected score .85 and over 16, .75-.85 43, .65-.75 26, under .65 13; median .78, two guitars at once .72.
  One of them is a man talking about programming: 102 "notes", expected .60. So the gauge bottoms out near .6, and .6 means nothing is known, not that 60 % is right.
- **Not better on Astra's four filmed clips.** `e2e.py big`: notes .88 -> .87, tab .82 -> .80, mostly killshot. The gains are on exact labels and on
  distortion; these four are fairly clean and were what the last round was tuned on. The hand-set mix is suspected (short notes both small
  ears are sure of get outvoted, though a rule for that alone changed nothing), hence a learned one (`blend.py`).
- **TabNet, our own model** (`video_tabs/tabnet.py`, 9.15 M parameters, trained from nothing on Colab): on EGDB's held-out
  pieces notes .878, right string for given notes .93, both .82 (two big ears: .872 and .867, no strings). On another player and guitar (`exp_tabnet.py`) strings .67-.69 (Guitab: .67 amp, .60 mix), distorted .63,
  killshot .83 (Guitab .65), reflections .35 (.14): ahead of Guitab, but part of the .93 is that one guitar's sound, and more steps did not change it.
- **Sound finds strings.** With the hand's logic added: killshot .94 without any video (hand alone .22-.29), player 3 .66 (`fit_strings.py`).
- **Brightness was part of it.** 10000 more steps with takes varied by some 8 dB from dark to bright (`train_tab.py --tone 3`): right strings on player 3 .69 -> .74 amp, .67 -> .69 mix,
  .63 -> .65 distorted, .61 -> .64 and .51 -> .52 on the clips never used for choosing; .93 -> .92 on the guitar it knows. Astra's clips are mixed (zeher_yt .23 -> .35, zeher_ig
  .33 -> .28). Next: SynthTab's 17 guitars and pickups (`synthtab.py`; 641 of 654 songs have labels within .02 s of the attacks).
- **Camera and string sound together** (`voice_weight.py`). As it is, string sound helps only where there is no camera (.18 -> .34-.39) and overrules a camera that was right: on bright
  guitars it always errs by one string, to the thinner side. Let each song correct its string sounds by what the camera chose, and it does no harm at a light
  weight (.808 -> .815, within noise) and carries .65 from sound alone: a hand seen for part of a clip is enough to tune the ear for the rest.
- **Where we and Astra differ, the recording mostly backs Astra** (`adjudicate.py`): a clear strike under 77 % of the notes only Astra wrote, under 50 % of those only we have (32 % at random
  moments, 94 % where both agree). 20 of our 48 extra notes were a ringing string counted twice.
- **Struck again or still ringing?** (`video_tabs/strike.py`) A new strike makes a note's overtones jump by 6 dB. Asked of doubtful repeats, except in steady runs of one note: reflections
  .87 -> .90, both zeher +.01, avivi -.01, exact clips level.
- **Filmed clips stay put**: all five listeners, tab .81 with video, as before; what grew is the exam and what sound can do alone.
- **Dev no longer tells listeners apart** (`combo.py`): all five .864 there against .862 for three, but .864 against .836 on the exam. Dev is six pieces of one player, with the
  pickup's ghosts in its labels, and two tabs by Astra; the exam's labels are clean and its players many. The mix is still the one dev prefers (a tie, broken by the other test clips).
- **What the labels call missed** (`ghosts.py`, `data/passing.py`). On the held-out player notes longer than .2 s are missed 6 % of the time, shorter than .06 s always. By the
  clean recording and the labels alone, half of the short labels in the mix clips are pitches passed through in a slide, or pickup ghosts. Without them F on those clips is .92, not .89.
- **A bar relative to the clip.** Distorted clips give fainter evidence throughout; one fixed bar throws half of them away.
- **Strings from sound** (`exp_string.py`): Guitab hears the right string for .60-.69 of the notes (a guess among the possible ones: .31-.38),
  the hand's logic alone .45-.59, our own small listener (`strings.py`) .51. With a hand in view the camera is far better
  (.93), so this is for clips without one.
- Astra's `reflections` tab leaves out notes that come back identically in both passes with all listeners sure, so that clip
  has a ceiling below 1.

## References, never mixed up

- `gtNN`: Guitar-TECHS player 3, per-string MIDI pickup. Truth.
- `killshot, reflections, zeher_*, avivi_*`: Astra's tabs. A strong opinion, with weak spots it listed itself.

`uv run python prepare.py` collects them into data/ from this Mac (not committed: other people's recordings).

## Tools

`redo.py <clip>` looks at a clip again, `numbering.py <clip>` ranks fret numberings, `handerr.py` compares seen hand and
reference frets, `who.py <clip> <seconds...>` draws frames with the fret grid, `why.py` says where the tab loses points.
