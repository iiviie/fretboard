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
2. **Hear** (`hear.py`; two panned guitars are separated first, `pan.py`). Five listeners: two big networks (`big.py`), our own TabNet, which also knows strings (`tabnet.py`), a small one (`ear.py`) and
   basic-pitch (Apache-2.0). Their evidence is weighed, doubtful repeats must show a strike (`strike.py`), and every note keeps the belief it got. Weights: `data/models/live` (not in git).
3. **Shots** (`views.py`). Cuts are found and shots from the same camera put together.
4. **Neck** (`neck.py`). Fret wires make a ladder whose rungs get closer; the best ladder near the line between the hands is
   the neck. A neck is a flat board, so a homography follows it through the clip: first against one frame, then twice
   against the average of the best frames, where the hand has moved out of the way.
5. **Frets** (`frets.py`). The strip is levelled, zoomed and flattened, and the fret law x(n) fitted to the wires. Which wire
   is number one comes from the wires, the inlays (3 5 7 9 12 15...) and how playable the heard notes would be.
6. **Hand** (`eye.py`, `native/hands.swift`). Apple's Vision finds finger joints; where it fails, skin over the neck does.
7. **Finger** (`finger.py`). The cheapest way a hand could play the notes, given where it was seen, which places on the neck are plainly bare (`bare.py`) and which string each note sounded like.

Only 2 is trained (`colab/`). Steps 1 and 6 need this Mac (Metal, Vision), so today it runs where the song runner runs.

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

### Fourth round (2026-12-23): five listeners, one of them our own

Three independent reviews went through this round (two reviewers after the first half, two after the second, two inside the building of our own model). What they
corrected is in here; where an earlier version of this text said more than was shown, it now says less.

**Exam** (`make_exam.py`, `ladder.py`, `combo.py`): EGSet12, exact labels, never trained on, every piece through three settings of an amp used nowhere else, over a
reel's backing, AAC, the splitter. Notes F:

| | clean | crunch | high gain | mean |
|---|---|---|---|---|
| last round's pipeline | .871 | .797 | .716 | .795 |
| three listeners, both big ears trained on Colab, as dev set them | .892 | .835 | .781 | .836 |
| the same at the five listeners' bar | .913 | .849 | .794 | .852 |
| five listeners | .912 | .865 | .810 | .863 |
| **lined up in time, a lower bar inside strums: as it is now** (`strum.py`) | .923 | .870 | .820 | **.871** |

Over its 12 pieces a mean carries +-.05 (95 %); paired, .795 -> .836 and .836 -> .863 are solid, differences under .01 are ties. It was read some 36 times; no mix was
picked by it, but dev calls three and five listeners a tie, so preferring five rests on it. On the other test clips three are as good or better (.850 against .838): five win on
chords and distortion, three on single lines. The next claim needs a fresh set (EGDB's RealData).

**The four filmed clips have not moved**: finished tab .81 with video (.82 last round, which was tuned on them), notes .87-.88. They are fairly clean, and Astra's tabs are the yardstick.

What each step gave:

- **Many missed notes were heard, below the bar.** On the older clips 89 % of the missed notes are among the candidates at a bar of .08 (38 % by chance); on distorted guitar
  72-77 % (32-52 % by chance), so there about half really are not heard (`exp_cands.py`).
- **The splitter as a critic.** Our old generated guitar was erased when put into a band and split again (-54 to -73 dB), so the ear had been trained on something that is not a guitar.
  Recorded strings playing generated riffs (`sampler.py`) and real players through random amps (`real.py`) survive. The same splitter runs on Colab over MUSDB18 (`split_gpu.py`).
- **Two big ears** (`big.py`, `train_gpu.py`): Riley's guitar-gaps and guitar-fl networks, trained on through EGDB's five real amps (`egdb.py`), .872 and .867 on its held-out pieces. Heavy distortion
  on the held-out player .46 -> .77. More steps no longer pay.
- **TabNet, our own model** (`tabnet.py`, `train_tab.py`, 9.15 M parameters, from nothing): notes .878 there, the right string for .93 of given notes. Alone it scores .868 on the exam.
  *On other guitars strings drop*: the held-out player .74 amp, .69 mix, .65 distorted on dev (Guitab .67, .60), but on the clips not used for choosing .64 and .52 (Guitab .64, .63) and far
  behind Guitab on both zeher clips (.35 and .28 against .69 and .57). So it is ahead on dev only.
  - Takes from dark to bright (`--tone 3`) helped on all five sets of the held-out player (.69 -> .74, .61 -> .64 ...).
  - SynthTab's 17 guitars and pickups (`synthtab.py`) did not (.74 -> .69, .52 -> .58, zeher_yt .35 -> .15). The theory that variety of guitars was missing is refuted, at least with sampled ones.
  - Three versions together hear notes a little better alone (.832 -> .844) but not among the five listeners; strings come from the tone-trained one.
- **A learned mix is no better than a hand-set one** (`fit_blend.py`: .854 against .853-.856 on held-out pieces), nor are riffs that correct themselves (`riff.py`: a gain only where Astra wrote one pattern five times).
- **String sound and camera** (`voice_weight.py`, `hear.calibrate`): as it is, string sound errs by one string to the thinner side on bright guitars and overrules a camera that was right. Tuned to the song by the
  notes whose hand was seen it does no harm (.808 -> .815, within noise). Where no hand is seen: tuned on one half of a clip and tested on the other, tab .30 -> about .52, nearly all of it from zeher_ig; killshot
  needs no tuning (.77), reflections and zeher_yt stay at .25-.3.
- **Struck again or still ringing?** (`strike.py`) A doubtful repeat must make its overtones jump 6 dB. +.01-.03 on three of Astra's clips, -.01 on avivi. It first shipped asking chords too, which do not jump when
  struck again, and cost the exam .864 -> .836 until a reviewer found it. Now chords and steady runs are not asked.
- **What the labels call missed** (`ghosts.py`, `data/passing.py`), for the held-out player: notes over .2 s are missed 6 %, under .06 s always. 39 % of the short labels in the mix clips are pitches passed through
  in a slide or pickup ghosts; without them F there is .91, not .89 (last round's notes gain .02 the same way). *On the exam it is the opposite*: single notes are missed 4 %, notes of three- and four-note chords 17 and 24 %, of full strums 44 %. **Chords are the weak spot.**
  - *Why*: a third of the missed strum notes had evidence above .4 and were dropped by a bar set on clips without strums. Lining the listeners up (each may be 2 frames off) and a bar of .4 inside strums brings
    six-string recall from .55 to .64 on the exam (read once; paired +.010, 95 % -.000 to +.023). That is two pieces, which hold 96 % of the exam's full strums: .55 -> .64 and .58 -> .68; on the four with a few of them
    nothing moved. Groups of four notes and more are a little less clean for it (precision .895 -> .873). "A strum strikes everything that rings", a learned judge and a prior over
    chord shapes failed on their check halves.
  - *What is left* is barely heard at all, the low E above all (.69 missed). EGDB, on which the big ears and TabNet learned, leaves low strings of some barre chords unlabelled: to be audited.
- **Where we and Astra differ** (`adjudicate.py`): a clear strike under 17 of 22 notes only Astra has and 24 of 48 only we have. Leaving out 20 near-repeats, which the test cannot judge, 18 of 28: no reliable difference.

**A language model on top** (`bars.py`, `finish.py`), blind and text only, from bars stacked so that repeats line up:

| finishes the draft | flat list, 8 clips (.820) | stacked bars, 8 clips | exam, 12 clips (.818) | about, per clip |
|---|---|---|---|---|
| Haiku 5.5 | .820 | .840 | .826 | $0.006 |
| Sonnet 5.6 | .830 | .838 | .822 | $0.02 |
| Opus 5.6 | .835 | .852 | .831 | $0.08 |

One run each. Laying the evidence out well lets the cheapest model do what the best one did from a list; most of the 8-clip gain is one riff. Drafts were from the middle of the round.

**What the pipeline expects of itself** (`expect`) puts clips in order (rank correlation .75 over 67 clips, .65 over their 29 pieces), it does not measure them: mean error .052, where always saying .88 is .073 off. **Clips that are
really under .8 are rated .12 too high, every one of them** (.76 -> .94, .65 -> .87). Rated .95 and over, clips have .93 on average and go down to .76. A clip with no guitar in it at all, only talk, gets .60: read .6 as "knows nothing".

**Reels**: two people playing one song, lined up by the band behind them (`bandalign.py`): The Walls .27 of the notes agree against .08 at wrong shifts, Reflections .18 against .02. They play different parts, so this
shows that the notes are real, not how many are right.

**Which fret is which, with true answers.** Two readers, working apart, numbered the necks of 28 reels from enlarged pictures (`neck_kit.py`, `neck_kit2.py`, `neck_truth.py`): no contradiction in some 300 wires. **The readers were AI agents, not people**; so were those of the
  30 blind necks below. A person has yet to check them, and before anything is claimed outside this folder somebody must.

- Last round's numbering: 11 of 15 on the first batch, 6 of 9 on the second; right answers had margins down to .01, so `frets_unsure` said little. (An earlier version of this text took Shinunoga E-Wa for a hand
  position five frets low. It was two.) On 5 of 28 it followed something that is no neck: a caption, a striped curtain, lanterns, knitwear. It trusted all of them.
- The inlay dots were always there. Averaging loosely aligned frames smeared them; laid exactly on each other first (`sharp.py`), they are plain to see, and `count.py` reads them.
- `number.py` weighs dots, inlays of any shape, the ends of the board, the hands and the playability of the notes. 14 of 15 on the first batch (tuned on), 7 of 9 on the second.
- **Blind test** (`freeze.py`, `score_frozen.py`): predictions for 30 more necks were written down before any reader saw the necks. New 19 of 22, old 17 of 22, which is a tie (4 won, 2 lost). Sure, each at its own bar: new
  on 15, all right; old on 15, 14 right. **What the test does show: all 5 strips that follow no neck are rejected**; the old method trusted 2 of them. (An earlier version of this text held the old method to the new one's bar and
  called it "sure once". Three strips had no truth to compare with.)
- What is left: over 57 reels, 11 of 59 strips follow no neck at all, so finding it is now the bigger loss; half covered shark fins, blank boards, very steep views.

**The camera teaches the ear** (`video_tabs/teach.py`, `exp_teach*.py`). On 40 reels with a certain neck, picture and pitch show the string of 1,855 notes (such labels agree with Astra's strings on .97 of 129). The last
two layers of TabNet's string side learned from them; its notes stay as they were. Six folds, no player or song on both sides:

| right string | before | taught | pitch habit alone, no sound at all |
|---|---|---|---|
| held-out reels | .57 | .65 | **.68** |
| Guitar-TECHS player 3, true strings | .68 | **.72** | .52 |
| finished tab without any picture, four filmed clips | .37 | **.61** | .57 |
| finished tab with picture | .80 | .80 | .80 |

By clip, without any picture: killshot .72 -> .67, reflections .32 -> .52, zeher_yt .28 -> .48, zeher_ig .18 -> .77, so one clip brings 60 % of it. Held-out reels: +.08, 95 % -.01 to +.17 (with playability .57 -> .69, +.02 to
+.21). On player 3 the two other variants gain +.01 and nothing: better hearing is not shown yet.

Most of the gain on reels is players' habits (which string people use for which pitch), not better hearing: a table without sound does as well there. The sign of real hearing is player 3, where habits mislead; +.03, within
noise (12 performances). It matters only where no hand is seen: with half of a clip's hand hidden, tab there .53 -> about .61. `twox` was chosen after seeing all columns.

**Our own eye** (`boardnet.py`, `boardsynth.py`, `train_board.py`; 14.7 M parameters): every pixel of a neck gets its fret and its place across, from one frame. It starts from ImageNet's weights and was then trained on drawn guitars only. On 43 real necks with known
numbers the frames of a reel together count right on 28 after 4,000 steps and 34 after 8,000. ("7 after 14,000: it learned the drawings by heart" stood here and was wrong. The weights were saved in half precision, one running
statistic passed 65,504 and became infinite: 8 of that layer's 160 channels silent at 4,000, 60 at 8,000, 112 at 14,000. `boardnet.save` now keeps statistics whole and refuses what is not finite.) Weights are chosen on real
necks, with players held out (`real_board.py`, `train_real.py`: 1,900 real frames, on this Mac only). Asked where the neck is when the old search followed something else (`find.py`), it brought back 5 of the first 8 such reels.

- **Its vote in the numbering** (`find.votes`, `fit_eye.py`): how many frets each frame is from a proposed numbering, one more cue in `number.py`. Necks left out, with the net that had only seen drawings: 41 of 45 right (40 without
  it), and all of the 37 it is sure about (chance over .9). The gain is one neck; what it adds is certainty (sure>.8: 40 instead of 35, all right).
- **Lessons from real frames**, players held out, before -> after: neck found in .87 -> .90 and .98 -> .99 of frames, count right in .66 -> .70 and .79 -> .86 of them, by all frames of a reel together 15 -> 16 of 22 and
  17 -> 19 of 21 necks. Both halves gain, but three necks more are within noise: with other frames of the same reels the first half stood at 18 and 18.
- **Only 16 numberings of a neck are tried with the hands and the notes.** They were picked by dots and wires alone, and once the right one was 22nd of 28. Our own eye now has a say in the picking: right one among them on 45 of
  45 (44 before), left-out result unchanged at 41.
- **The intact weights** (step 14,000, taken from the training's own backup): on 43 real necks found in .98 of frames and, by all frames of a reel together, counted right on **38** (32 with the damaged weights in use before).
  Alone, with the wires, they number 41 of 44 left-out necks (damaged: 34). *Together with dots, hands and notes nothing is gained*: 40 of 44, before 41. What fails is the same few necks: a black board without visible dots, one
  seen almost along its edge. The net's gain is certainty: with its vote all four filmed clips are numbered right **and sure** (one of four without it).
- **Neck pictures rebuilt** from frames really laid on each other: on 20 of 71 necks nothing had been (a division by zero on flat areas). The dot reader could also pass over a clear dot, or count cells too narrow to show one.
- Tried and dropped: letting our own eye propose the ladder of wires itself. The wires alone give the right ladder on 43 of 47 necks, with its proposal on 44; what fails is where the counting starts.

### Fifth round (2026-12-24): where the filmed clips still lose

`film_errors.py` lists every lost note of the four filmed clips. Of 268 true notes 244 are hit; 18 of those stand on another string than in the reference, 24 are missed, 41 are extra.

- **Strings.** In 17 of the 18 the reference is nearer to the seen hand than we are, so it looked as if the hand had too little say. It has not: on recordings with true strings and a simulated hand that errs as the camera does (measured on the
  clips: .5 fret per clip and 1.1 more that change within .25 s; `fit_see.py`) no other prices for reaching, moving and leaving the hand do better than +.003. Single fingertips are worse than the hand's range (`exp_tips.py`), and a hand seen
  without error would give +.03.
- **The sound of a string had too little say beside a seen hand** (`exp_voice.py`: 26 recordings of player 3 and the 13 held-out EGDB pieces whose music is in no training piece, true notes, simulated hand; with really heard notes the gain holds too: tab .673 -> .694 and .417 -> .427). Right string, by weight:

  | weight | 0 | .15 (before) | **.4 (now)** | .6 | 1.0 |
  |---|---|---|---|---|---|
  | player 3, amp / band / gain | .757 .791 .781 | .777 .798 .779 | **.798 .812 .798** | .802 .817 .800 | .799 .822 .765 |
  | EGDB, clean held-out pieces | .859 | .901 | **.930** | .944 | .950 |

  The filmed clips do not show it: .816 before, .810 now, two notes of 268. Letting each song set how far its string sound is trusted did not help.
- **Bends** (`video_tabs/bend.py`, `exp_bend.py`). On one filmed clip the ears wrote the note a bend arrives at, so `13b15` came out as another string's fret, often twice. The pitch is now followed finely around every note: a bend starts on the pressed fret,
  most of its climb comes after the strike, and it does not rest on the frets in between (a slide does; .93 of labelled bends pass, .10 of slides). Killshot: notes .84 -> .89, its four marked bends found, three on the right fret and one a fret high. *That is the clip it was built on, four notes.* On 78
  labelled licks and 20 takes of player 3 nothing changes, for there the ears name the pressed fret already; on GuitarSet's solos no slide is taken for a bend. So: shown to do no harm, not yet shown to help elsewhere.
- **Seven of EGDB's twenty held-out pieces are not unseen**: their music is also in training pieces (`egdb.TWINS`). Every number above that is quoted on "EGDB's held-out pieces" is somewhat too high for that reason (string by sound .998 on six of them, .877 on the others).
- **Repeats of a pitch still ringing** (20 of the 41 extras). Under half show a strike. But where labels are true, repeats without a clear strike are still real 70-90 % of the time (`exp_repeat.py`), so asking harder would delete real notes. Left as it is.

- **A guitar tuned down** (`video_tabs/tuning.py`, `exp_tuning.py`). Everything took standard tuning for granted, so on a guitar half a step down no fretted number was right. Now, when at least 8 % of the notes lie below the low E, the lowest one that keeps coming is taken for
  the open string: Eb means all strings half a step down (16 of 16 labelled pieces, tuned anew by moving their pitches), D means drop D (31 of 34). A whole step down for all cannot be told from drop D this way. One take in 230 recordings was called wrongly at a bar of 4 % (a bass behind
  player 3), none at 8 %. *It speaks seldom*: most of the re-tuned pieces never play that low, and then the error stays. The pitches alone do not help (right .5 to .8 of the time), the cost of fingering neither; where frets lie under the fingertips tells one semitone apart in .92 of
  comparisons over 77 clips (`exp_tune_hand.py`), not enough to overrule standard tuning, which nearly every clip has.
- **Slides** (`exp_how.py`): on 78 labelled licks 56 of the 59 slides written fall inside a labelled one, and 56 of 93 labelled slides are found. Hammer-ons and pull-offs have no labels there.
- **Hearing used over 5 GB on recordings of 40 s and more**: eight windows at once on the graphics chip, and its memory never given back. Two at a time and given back: 2.3 GB, the same notes to the last digit on three reels.

- **Acoustic guitar wants no other vote** (`exp_acoustic.py`). The weights of the five listeners were only ever set on electric guitar. 700 other votes on 41 training clips of GuiFiR (songs in neither val nor test): chosen without a channel and scored on it, -.002; on val no single change is worth more
  than +.007. Nothing adopted. GuiFiR's *training* labels are rough (median .53 of them agree with what is heard, val's .90, another clip's labels .08), so they are no good for teaching ears either.
- **How much hearing is really left on clean lessons**: of val's 609 labelled notes 563 are heard within .2 s. Of the other 46, 33 are loud (> .6) in at least one listener, 23 are quick repeats of a pitch still ringing, 4 were heard by nobody. The .84 counted at .10 s is mostly the labels' own looseness.
  The exam cannot show much more progress in hearing; distorted reels with a band could, but have no true tabs.
- **Strum lessons: failed by limits set beforehand** (`strum_train.py`). Both big ears learned from 20,000 strummed chords in 7,400 voicings. New voicings went up, but the low E inside real strums only .66 -> .69 and .67 -> .70, where .76 was
  asked. Nothing was adopted.

### A fresh exam (2026-12-24)

GuiFiR-Vid (kmu-ee-ailab, 2026; non-commercial research): ten-second clips of acoustic and classical lessons, each with the tab of the moment, the capo and the corners of the board, by its authors. Nothing here was ever set on it before. Rules in
`guifir.py`, written before the first run, changed only by what validation (30 clips) and an independent review of the key showed, before the pipeline read the 100 test clips. The review found, among other things: the test file counts frets from the capo,
validation from the nut; labels run by two clocks; open strings are often left out; boards end at fret 19 or 20 and widen; one channel (player, guitar, room, camera) stands behind many song names, so leaving out songs leaves nothing out.

**Validation, the whole pipeline, sound as it is, a note right within .10 s** (30 clips, 13 songs; the 26 in standard tuning):

| | notes F | right string and fret, F | necks numbered right, of 30 |
|---|---|---|---|
| sound alone | .86 | .67 | |
| with the picture, our eye as it was | .86 | .80 | 13 |
| **with the picture, our eye after 190 lesson clips, weights refitted** | .86 | **.84** | 30 (left out: 29) |

The picture adds +.12 per song now (95 % +.05 to +.20; better on 9 songs, worse on 2 of 13): the first gain from the camera here that is measured on tabs written by people and is beyond chance. With .2 s of slack instead of .1 (the labels follow a cursor drawn in the
video, two thirds of the notes "missed" are heard .10-.25 s off): notes .91, right string and fret .88. Every clip was seen by an eye that never saw its channel; the weights of the numbering were refitted on these clips and the reel necks, so the tab numbers of the
last row are a little kind, the left-out count is not. A capo hardly matters for the choice of strings (.64 -> .65 with the true one, sound alone), and ten seconds of notes do not give it away.

**How our eye learned them** (`guifir_auto.py`, `guifir_pack.py`, `train_guifir.py`): the drawings hold no sound holes, no capos and no classical heads, and the net counted 8 of 26 validation clips right. GuiFiR's own training clips carry no corners, but the wires, the
board's ends and the tab (a finger must stand where the tab wants one) labelled 190 of 656 clips by themselves, 11 of 11 right where it can be checked. After 1,000 steps on five of those channels it counts **25 of 26 clips of channels it never saw** right, from eight
channels 15 of 15. More steps bring nothing, more different guitars do. On the reels' 43 necks it is a little weaker alone (37, before 38), and in the whole numbering equal (41 of 44); averaging old and new weights only trades one for the other.
`fit_both.py` learns the weights of dots, wires, ends, hands, notes and eye on both worlds: left out 41 of 44 reels and 29 of 30 lessons right, all 61 it is sure about.

**Test set, every reading so far:**

| read | what | result |
|---|---|---|
| 1 | our own eye alone, single frames (`board.pt`, step 14,000), key without the clocks | neck found in .82 of 2,003 frames, counted right in .61, every fret within half a fret in .52; by clip 58 of 99 |
| 2 | the whole pipeline, once, nothing changed after validation (100 clips, 32 songs) | notes .887, right string and fret **.828** (sound alone .690); necks numbered right in **96 of 99** clips |

Reading 2 in full, F at the labelled moments, a note right within .10 s:

| | clips | notes | right string and fret | the same, songs weighed alike (95 %) |
|---|---|---|---|---|
| sound alone | 100 | .887 | .690 | .674 (.582 to .754) |
| **with the picture** | 100 | .887 | **.828** | .823 (.756 to .874) |
| sound alone, standard tuning | 97 | .890 | .711 | .695 (.613 to .767) |
| **with the picture, standard tuning** | 97 | .890 | **.854** | .850 (.815 to .882) |

- **The camera earns its place**: +.150 per song (95 % +.089 to +.224), better on 26 of 32 songs, worse on none. Validation had said +.12 and .84 in standard tuning, so nothing was bent to fit it.
- **Whose guitars**: the eye that looked at a clip never saw that clip's channel. By clip it now counts 96 of 99 right, where the eye before the lesson clips, alone, had 58; not the same thing measured, for reading 2 also uses dots, wires, hands and notes.
- **"Sure" is not always right**: 84 of the 87 clips it calls sure are. The three others are all one song (`acoustic_Unholy`), each one fret off. On validation and reels "sure" had been right 61 of 61.
- **What is left is mostly hearing, or the labels** (see "How much hearing is really left"): of 2,705 labelled notes .838 are heard, and .955 of those get the right string and fret. With .2 s of slack .885 are heard (notes .913, right string and fret .853).
- **A guitar tuned otherwise fails outright**: the three clips of `acoustic_YourName` sound a semitone below what the tab says; their necks are numbered right, their notes heard (.78), and every fret is wrong, because `tab.py` takes standard tuning for granted.
- The labels often leave open strings out, so an open string of ours without a label counts neither way. Over whole clips, open strings left out on both sides: notes .845, right string and fret .807.

| read | what | result |
|---|---|---|
| 3 | the same after the changes of the next section (made for reels, nothing looked at here) | right string and fret .828 again, necks 96 of 99 again; sure on 78, right on 76 |

### Blind on reels nobody had read (2026-12-24)

`blind_kit.py`: the pipeline's numbers for 65 necks of 51 reels were written down and sealed with a hash, then two AI agents per neck, working apart and without our numbers, numbered the wires from enlarged pictures. Where both agree (52 necks), against our frozen answers:

| | right | wrong | said nothing |
|---|---|---|---|
| all | 40 | 5 | 7 |
| those we called sure (35) | **34** | 1 | |

The readers are AI agents again, not people; 13 of the 65 sheets have no agreed answer (11 show no neck, on 2 one reader only guessed), and no two readers gave clashing numbers. Two of the 7 silent ones had too few notes to say anything. What failed had two causes, both mended afterwards, so the numbers after are no longer blind:

- **Necks filmed from beside the head** were never found: the nearest frets are several times wider than the search allowed. Searched now: right ladder first on 43 of 44 blind necks (before 39), on 45 of 47 old ones (before 46). Taking near wires for broad bands with two edges, the other idea, brought nothing (`exp_wide.py`).
- **Our own eye outvoted the dots** on every one of six wrong necks. A frame of it that is three frets off is no stronger evidence than one that is one off, so each frame's vote is capped at one fret (`fit_trust.py`, 126 necks): left out, the mean surprise falls from .36-.45 to .26-.33, the number of necks right stays (88-89 of 96 reels) or rises (lesson clips 25-27 -> 29-30 of 30).
- Seen from beside the head, two of the four necks it called sure were wrong before the cap, so such necks are numbered but **never called sure**.

After both, on the same 50 necks that have notes: 46 right, 3 wrong, 1 silent, sure on 36 and right on all. Lesson clips and the four filmed clips are unchanged (.836; notes .906, tab .811).

### How few frets are enough? (2026-12-24, validation only)

`exp_cut.py`, rules written before the first score: val's pictures cut down to 5, 7, 9 or 12 frets. Our own eye alone, with weights that never saw the channel, against wire spacing and inlay dots read from a neck laid straight by the *labelled* corners, a help the eye does not get.
Share of windows numbered right, channels weighed alike (30 clips, 8 channels, 551 windows; 95 % in brackets):

| frets in the picture | 5 | 7 | 9 | 12 |
|---|---|---|---|---|
| nut in the picture: spacing and dots | .26 | .26 | .26 | .32 |
| nut in the picture: our eye | **.72** (.44-1) | **.78** (.50-1) | .53 (.22-.88) | .53 (.22-.88) |
| no nut: spacing and dots | .27 | .27 | .29 | .29 |
| no nut: our eye | .33 (.14-.54) | .50 (.26-.75) | .51 (.27-.74) | .38 (.12-.65) |

Better than spacing and dots, but the intervals are wide and without the nut it is right half the time at best. Its mistakes are mostly one fret exactly, on classical guitars without dots: it knows roughly where it is, not exactly. Whole pictures give it 11 of 15 clips where the same frames cut to 12 frets give 8.
In the pipeline the notes, the hand and the board's ends settle that one fret; the eye alone does not. **So the claim a paper would stand on, numbering a partly hidden neck from one look, does not hold yet, and the sealed clips were not read for it.** What might change it: training on hard cuts of dotless necks, and more channels to test on.

**What is new here, and what is not** (four searches and a sceptic, 2026-12-24). Tab from sound and picture together is not new (Paleari and others 2008; a product and several open projects do it on phone clips), nor is numbering frets from inlay dots and the
spacing law (Motokawa and Saito 2008), nor teaching a transcriber with camera labels. Not found elsewhere: a map that gives every pixel of a neck its fret from one frame, and numbering unknown, partly hidden guitars without any setup from dots, wires, ends, hand and
notes together. Neither has been compared with another method yet.

**Licences, and what is not in this repository.** The weights behind the scores above are not published: they learned from EGDB (no licence stated, only "feel free to use"), MUSDB18 and GAPS (non-commercial; GAPS stands behind the
guitar-gaps weights, whatever their own label), Cambridge-MT multitracks, and in part from other people's reels (`side.pt` and an earlier neck network; none of the files video2tab ships did). SynthTab and Guitab are non-commercial, IDMT-SMT-Guitar allows no derivatives and is used for setting limits and for tests only. Our own eye
starts from ImageNet weights. Which reels were used stays on the machine that has them (`notes.private`). Without those weights `tab.py` falls back to two small listeners and the old neck search, which score lower.

### One more reel, checked by hand (2026-12-25)

A 26 s cover sent in after everything above was finished: a mirrored video in red light, the first frets under a string wrap. The pipeline said "unsure" and was wrong. Its three mistakes, and what was done about each:

- **It followed the window blinds** for the first half: slats make a fine ladder (1.02, a neck is one from .72 on), while our own eye saw the neck elsewhere all along and nobody asked it. `views.missed` now counts how many of the wires our eye
  sees are not on the strip. On the 113 studies of the reels so far in which it sees a neck: mostly 0 or 1, 4 and more on 21, and 14 or 15 on the three where the two were looking at different things.
- **It cut the neck off** at the 6th fret in the second half, and the dots at 3, 5 and 7 with it: one fret too high. From 4 missing wires on, a study is made once more from where our eye sees the neck (`views.again`). On five reel necks with known numbers
  (`exp_again.py`) all missing wires came back and the ladder fitted better each time; the four that were right stayed right, one on a plain maple neck was wrong and stays wrong (unsure before and after).
  The second study is only believed with **both hands along its neck**: on one reel our eye looks at a second guitar that lies on the bed, and numbers it with certainty, two frets off.
- **Parts of one shot** (long shots are read in pieces) were numbered apart. Now they must count alike where one ends and the next begins (`views.agree`), so the clear part helps the other. The first version took a right neck along with its wrong
  neighbour, filmed from beside the head; such a part is now helped but does not help.
- **A false hand** (a thumb, a sleeve) seen in single frames pulled a riff at the 5th fret to the open strings: the lowest hand always won. Now it must also be there in the frames around (`eye.STEADY`). 77 of 14,515 notes on the reels moved.

Nothing else moved: lesson clips (val) .836 and 30 of 30 necks, four films .906 / .811, 46 of 50 known reel necks and 36 of 36 sure ones, all as before. The sealed clips were not read. Of the 94 notes written down after checking every one of them
against picture and spectrum (by an AI agent that started from the pipeline's tab, so this flatters it), the pipeline alone has 79 on the right string and fret: F .85, before these changes .79.

Tried and dropped: taking a note for the ringing octave of the one before when it starts without an attack (on the lesson clips most of what it would delete is real, 54 of 65 notes); dots on the edge of the neck, where the player looks (90 -> 89 of 96 reel necks).

Still open, seen on this reel: strokes that do not sound new are missed, but the picking hand shows every one of them, and also that a whole passage is played without it. Nothing here looks at the picking hand yet.

### Places the picture shows bare (2026-12-27)

On one reel eight notes stood where the picture shows no finger, right pitch, wrong string. Asked what every place had cost (`exp_bare.py why`), the answer for most of them was: **the picture's evidence never reached the choice.** `finger.assign` was told only the lowest and highest
fret of the hand, .55 a fret outside it, the same for all six strings. That a place lay open to view was seen (`touch`) and used by nobody, and the right place lost by .1 to .7 to a shorter way for the hand or to the sound of the string.

- **`touch` could not have said it.** It is the change against the averaged neck, and where the hand rests most of the time the hand itself is in that average (and in the straightened neck too): it says "unchanged, bare" exactly there. So `bare.py` goes by colour: what skin
  looks like in this clip (at the finger joints) against its open board (four frets and more from the hand). Which edge is the high e is told by the knuckles, they lie on its side: right on all 31 cameras of the lessons with labelled corners, and on 87 of the 89 reel cameras where it answers (the two others are one reel filmed from the headstock).
- **A bare place costs 1.5**, less the more of it is covered, nothing from .6 on; open strings never pay; where skin and board look alike (some maple necks) it counts less or not at all. Where the neck runs out of the picture nothing is said. The numbering of the neck does not see it.

Right string and fret, F, before and after:

| | clips | songs | before | after | notes better / worse (chance) | per song (95 %) |
|---|---|---|---|---|---|---|
| chosen on: four filmed clips, Astra's tabs | 4 | 4 | .813 | .816 | 3 / 2 | +.003 |
| looked at while choosing: lessons, val, standard tuning | 26 | 12 | .836 | **.855** | 14 / 2 (.004) | +.014 (-.005 to +.042) |
| **not used for choosing**, first set | 41 | 24 | .662 | .673 | 16 / 7 (.09) | +.012 (-.001 to +.027) |
| **not used for choosing**, second set | 56 | 26 | .616 | **.637** | 36 / 12 (.001) | +.022 (+.007 to +.039) |
| both together | 97 | 37 | .635 | **.652** | 52 / 19 (<.001) | +.018 (+.006 to +.031) |

- The two sets are clips of GuiFiR's *training* part, songs in neither val nor test, whose tabs were lined up with the sound by pitch alone; labels are rough there (.22 s of slack), so only before against after means something. The first left the question open (a first count of it, 18 / 5, was wrong: `tab.join` tuned the
  strings' sound in the notes it was given, and the second run with the same notes tuned it twice; it works on a copy now). Nothing was changed after it, and the second set, its rules written before a note of it was heard, settled it. The sealed clips were not read.
- **Chance above is counted note by note, which flatters it.** By song it is p .006, by channel .11 (+.010 a channel, 7 of 11 up): over half of the better notes are one player's, and without that channel a clip gains .008, not .017. The second set alone holds by channel too (6 of 6 up).
- **Most of it comes from which frets are bare, less from which strings** (`exp_bare.py control`): the same price for all six strings of a fret gives .649 on the 97 clips, the neck turned upside down .648 (51 better, 31 worse). The strings are read right all the same: on the labelled notes the true string is charged .18, the others of that fret .38.
- **The gain is on guitars without a capo**: 27 better, 4 worse. With one 25 / 15, within chance, and 9 / 15 without one song. Of the 15, seven are fretted notes whose finger was not seen and that went to the capo's fret, five are open strings that sound at the capo with no finger on them and were moved away. Notes behind the capo, where nothing sounds, rise from 52 to 70.
  Many of the training part's own labels lie there too (239 of 1,281), so the levels with a capo are too low; without those labels all 97 clips go .674 -> .695.
- More than half of the gain on val is one clip. On the first set most notes that move go from a bare place to an open string, and the labels often leave those out, so most moves count neither way.
- **On the reel itself** three of the eight come right. What holds the others: for half a second the track of the neck was given up, the hand with it, and its place filled in from before and after, four frets off; a slide heard into the note wants the string of the note before, and that is dearer (2.5) than any bare
  place; the finger half covers the wrong place, or the hand covers both. On the reel checked by hand on 2026-12-25 not one note moves.
- **On 92 phone reels** 109 of 10,769 notes move. There are no true tabs for them, so the places were looked at in the pictures, by an AI reader who knew which was which: before the last repair 82 of 114 fitted the hand better, 8 worse, 24 could not be told. Six of the 8 were one reel whose neck runs out of the picture: the black beyond it was
  taken for open board. Such places are silent now and black is no board colour, which undid those six and one or two good ones, put four more under the hand and one beside it.
- Known to be weak, no harm to a tab found: on 9 of 37 reels looked at the string lines are a string or more off at one end of the neck; in a stage light that flashes red the fingers look like board; frames where the track was lost are asked too. About half of the reels get no price at all (light maple, red or dark light).
- It costs about half a second for a reel of 36 s, and a study is 26 MB larger there (`small`). Studies kept from before have no such strip: with them nothing changes until they are made again.

Tried and dropped: **the same phrase placed the same way** (`exp_twice.py`). The premise is true: a note and its twin in a passage with the same pitches and rhythm lie on the same string .99 of the time (EGDB, GuitarSet, player 3; any two notes of that pitch: .79-.90), only not in position exercises (.25). With a simulated hand
and true strings, passages that share their evidence gain .01 (player 3 .802 -> .816, EGDB .930 -> .936). On real pictures nothing is left of it: 1 better, 0 worse of 357 notes with a twin on the 97 clips, 3 and 3 on film and the two reels. Also dropped: letting a covered place cancel the price for being far from the hand (film
.819 -> .813, val .855 -> .853).

### The neck counted twice (2026-12-27)

One of the four filmed clips scored .760 from a study kept earlier and .434 from the raw video with today's code (.310 with MediaPipe's hands, the finder a hosted version would use), where the sound alone gives .636: the picture made it worse. **The cause: its frets were counted twice as dense as they are.**
Blurred, washed-out wires show two edges each, a ladder that takes every edge for a wire has more rungs, and more rungs score higher. In all three parts that went wrong the ladder's frets lie half as far apart as our own neck net (`eye`) sees them (1.0 to 1.4 octaves off; the other eleven filmed parts within .2).
The net did object, but its objection is capped at one fret a frame and lost.

One thing changed at a time, Apple's hands, right string and fret on that clip:

| | in parts of 25 s (as it runs) | in one piece |
|---|---|---|
| the code from before the speed-up | .434 | .062 |
| today's code | .434 | .093 |
| today's code, double ladders turned down | **.698** | **.760** |

So the faster code is not to blame. Cutting into parts is a second, smaller cause: each part has less to go by. The study kept earlier had escaped because its strip shows frets 8 to 22 only.

What changed (`exp_neck.py` switches each off):

- **`number.astray`**: a ladder is turned down when the net sees the frets more than half an octave closer or further apart. The net may misread which fret it sees, hardly how many lie between two places: on 180 necks with known frets the two agree within a seventh on nine of ten. At least three frames must speak and three of four agree.
  If no believable ladder is left, the part says "no neck" and the sound decides alone; that is what happens to the first part of this clip with Apple's hands, by a narrow margin (its next ladder fits .69, a neck begins at .72).
- **`eye.picking`**: MediaPipe often shows only the picking hand, and it was taken for the fretting one. Where the two were never seen together, a hand that reaches past the end of any fingerboard is the picking hand, and so is all within a hand's breadth of where it rests.
- **`views.rim`**: two parts of a shot are laid on each other by a line through five frames, not by one, which may have slipped.

| right string and fret | before | now | notes better / worse | no hands | no picture |
|---|---|---|---|---|---|
| film, studies kept earlier | .816 | .816 | 0 / 0 | .601 | .615 |
| film, Apple's hands | .731 | **.797** | 21 / 4 | .719 | .615 |
| film, MediaPipe's hands | .668 | **.715** | 22 / 10 | .666 | .615 |
| val, 26 lessons, kept / Apple / MediaPipe | .855 / .855 / .853 | the same | 0 / 0 | .805 / .836 / .821 | .669 |
| 97 lessons of the training part | .652 | .652 | 0 / 0 | .635 | .493 |

Clip by clip, before -> now (no picture): Apple .434 -> .698 (.636), .834 -> .834 (.503), .819 -> .819 (.483), .839 -> .839 (.839). MediaPipe .310 -> .496 (.636), .847 -> .847, .765 -> .765, .750 -> .750.

- **This is a repair of one clip, not a gain in general.** All that moves on film is that clip, so the interval over clips reaches down to zero. On 96 reel necks with known frets 88 -> 89 are right (the one through `rim`), 5 -> 4 wrong, the 75 called sure all right as before; 45 of 13,406 notes move, all on that reel.
- **With MediaPipe two of four clips are still worse than no picture.** On the one above the first part is still numbered wrong (chance .42). On the other it sees a hand in 21 % of the frames, and a place filled in between pulls three or four notes. A lower threshold for finding hands (.3 for .5) gives .698, .834, .617, .839 for .496, .847, .765, .750: up on two, down on two, not taken.
- **Unsure is not wrong.** Of 25 necks called with a chance from .4 to .8, 21 were numbered right. Going by the sound alone wherever the neck is unsure costs val .855 -> .776 (0 better, 34 worse) and the 97 lessons .652 -> .611 (6 / 77). Only below a chance of .5 is it a draw on the lessons (0 / 2 with MediaPipe) and a help on that one clip (.496 -> .605); 6 of 7 such necks were right, so it is not in.

Tried and dropped: weighing the picture down in proportion to doubt, or mixing the hand's place over all numberings by their chance (lessons 0 better, 6 worse; nothing on the clip); letting the sound of the strings vote on the numbering (88 of 94 reel necks right with it and without), or forbid one (the misfit of right and wrong necks overlaps);
an unsure part borrowing the ladder of the part beside it (it lands within .7 fret where both are known, but .698 -> .667 and .496 -> .388 on the clip and no neck won elsewhere); a hand at least one to three frets wide; filling shorter gaps between hands. **One piece instead of parts** helps this clip (.760) and hurts others (MediaPipe .847 -> .712 and
.765 -> .564, Apple .819 -> .765); of seven reels two lose their neck and one gets a wrong one called sure. Parts stay at 25 s.

### What a stronger reader looks at (2026-12-28)

All 440 pictures the stronger reader made for its tabs were gone through and compared with what our program looks at. The code of what follows is in the tool's own repository (`video2tab`), on the branches named.

- **Where the filmed clips lose now** (four clips, 268 notes, against a second tab that is an opinion): 20 missed, 46 too many (25 of them repeats of a pitch still ringing), 21 to 31 in the wrong place, and the wrong sign (picked, hammer-on, pull-off, slide, bend) on 113 to 117 of the 248 notes heard right. Signs and repeats are the largest losses.
- **Worth little, measured**: more pictures a second of the fretting hand (slide against the rest AUC .65 with 10 and with 24 to 30), a second and closer look at doubtful notes (at most about 20 of 248), slowed listening, a delay for each clip.
- **Slides that are jumps** (`glide`, 5d58f48): takes the name "slide" from 63 notes on eight clips. Two blind readings of the fretting hand agree on 60 and find it right on 51 (.85; needed .67). On four filmed clips .7725 to .7889, too few to be called a gain. Switched on in its branch.
- **Strokes of the picking hand by hand-made rules** (`strokes`, code in c9eb4ab, taken out in 2807af1): struck or not, AUC .97 on the four clips it was set on and **.79 on the four it was not** (needed .85), and the lessons lose .007. Failed. The delay between picture and sound and knowing when to be silent are what fails: with the delay the readers saw, one clip would have .88 for .65. Two blind readings agree on 274 of 320 moments, so the motion can be seen. Those eight clips are used up as a test.

### Four ideas against the largest losses (2026-12-28)

Each had its rule written down before the first score. The code is in `video2tab`, on the branches named; every branch holds its own report.

- **One network that judges every note start** (`starts`, 84c2c0c): dead. With exact labels and players left out it is good (struck again or still ringing: AUC .970, today's rule .841; picked, slurred or slid: .851 balanced, today .581). On filmed clips it is not: .612, then .649 with amps and a band in the training sound, today's listener .660, asked .75 (171 moments read blind, six clips). Why it does not carry over is not known; no training sound went through the splitter. No GPU time was spent.
- **An eye for the picking hand, taught by the sound** (`strokeeye`, fc479df): dead. On unseen lesson channels .892 against .828 for the hand-made rule, on the four hard filmed clips .699 against .891. All its teachers pluck with the fingers. What it showed about the hand-made rule matters more: of the .22 missing to a perfect score on unseen clips about .12 is a wrong delay between picture and sound, .06 the rule and .03 the eye.
- **The tuning, from sound and picture together** (`tunings`, c530bb4): saying it is worth far more than finding it. Lessons moved to eight other tunings: right string and fret .25 taken for standard, .59 with the finder, .95 when the tuning is said. So there is `--tuning` and `--capo` (c02db34). The finder calls no standard clip otherwise (128 unseen clips) but finds only .38 of those in its five tunings; asked was half.
- **A tab printed in the video** (`screentab`, 1081c42): read .95 right, the capo right on 101 of 101, no false alarm on 88 reels. 9 of 40 public lessons show one. The gain is small where the neck is in view (.791 to .797, then .659 to .678 on 170 other clips) and large where it is not (.688 to .823 and .549 to .663, with the neck taken away in the calculation only).
- **Signs are worth nothing as they are**: on eight filmed clips 389 of 634 are right against the second tab, and "picked" everywhere gives 392.
- **Two witnesses for the sign**, the picking hand and the written context, decided after the places (`signs`, b780653): **failed**. .85 right on notes that had been seen, but on eleven fresh clips .558, with "picked" everywhere at .506 and today's signs at .571 (77 notes, scored once; asked .75). On seven of the eleven clips it says nothing. Where it reads the hand (four clips) it is right at .79 against .64 today: a hint for a next try, which needs other clips and first a better truth, a recording with known picks, hammer-ons and pull-offs. Not switched on.
- **Notes lost with the band** (a side result, being followed up on branch `band`): ten of those eleven clips have a band behind the player, and 48 of the 126 notes the readers agree on are gone once it is taken out. A stroke was seen at .42 of the lost ones, at .50 of those that stay and at .20 of random moments: many seem to be the player's own.
- **The steadier reading** (`steady`): the first version did not carry over to 28 new videos (-.011, between -.053 and +.028): a rule had been thrown out too early, and necks were numbered backwards. Repaired (b64b7a7) and read once on 33 videos nobody had looked at: notes in the same place .838 to .887 (12 clips) and .902 to .936 (21 players, within chance); the hand's place is clearly steadier on both. Lessons are no better. "Sure" is said less often (25 instead of 45 of 84 readings) and holds more often.

## References, never mixed up

- `gtNN`: Guitar-TECHS player 3, per-string MIDI pickup. Truth.
- `killshot, reflections, zeher_*, avivi_*`: Astra's tabs. A strong opinion, with weak spots it listed itself.

`uv run python prepare.py` collects them into data/ from this Mac (not committed: other people's recordings).

## Speed (2026-12-26)

A 26 s reel, from the video to the notes on their strings, on a 16 GB M-series Mac: **50-52 s, was 376 s**. The same 92 notes, all 92 on the same string and fret.

| | before | now |
|---|---|---|
| splitting off the guitar | 16 s | 14 s |
| hearing | 32 s | 4 s |
| the picture, two parts, each studied twice on this reel | 313 s | 48-50 s |
| joining | 15 s, with writing the files | 2 s |

Sound and picture run side by side (`tab.both`), 3.4-4.4 GB in all; a job over 5 GB is ended (`guard.py`).

- **Less work, not more cores.** The slow steps were general functions called on small pictures thousands of times. They are now one compiled loop each: the wires and the ladder (`quick.py`), features, alignment and medians around the neck (`follow.py`). The big listeners sent every time step of a GRU to the graphics chip on its own; one Metal kernel walks through time by itself (`big.py`). Four hand finders stay alive instead of one new process for every 64 pictures.
- **Same answers, checked** (`speed.py`, `speed_sound.py`): three film clips number for number, six recordings with 3,145 notes, one whole reel. Three film clips are few. A review of the merged code found what they had missed: on pictures with over 4,000 features the tracker kept other features than before (one of 99 reels has such a stretch). Repaired; the search now counts the whole picture as OpenCV does.
- **Two parts of the picture side by side** save 5 s and cost .9 GB: off.
- **Starting from our own neck net instead of the clearest bars** (`exp_first.py`, 124 necks with known frets): reels 75 of 94 right for 73, sure and right 68 for 63; lessons 29 of 30 for 30, one of them wrong and called sure; 1.5 s less for a neck on average. Not switched: the lessons get worse and the time hardly changes.
- **Making both studies and taking the surer one**: 76 of 94 and 30 of 30 on the same necks, sure and right 96 for 88, no more wrong ones among the sure. Four necks won and one lost is within chance, the rule was looked at after the fact, and it costs a second study everywhere. Open.

## Tools

`bash reel.sh LINK` takes one reel from its link to a tab: download, split, hear, look, write (about a minute for 26 s on this Mac, plus the download).

`listen.py TAB REEL_ID OUT.html --first T` makes one page to hear a written tab against the reel: his guitar, the tab, both, with or without the rest. `play_tab.py` makes the sound: it reads the tab as it is written, note for note; only the tone is matched to the recording.
The separated backing can still carry the melody, so the page starts without it.

`check.py` serves a page on this computer only (http://localhost:5195) where a person corrects the tab of a reel by ear and eye; `check.py score` then says how good the pipeline's tab was. No such tabs exist yet, and they are what the work on distorted reels lacks most. Whoever corrects sees our tab first, so
the score will flatter us a little.

`redo.py <clip>` looks at a clip again, `numbering.py <clip>` ranks fret numberings, `handerr.py` compares seen hand and
reference frets, `who.py <clip> <seconds...>` draws frames with the fret grid, `why.py` says where the tab loses points.
