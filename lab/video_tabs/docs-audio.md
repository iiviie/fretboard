# The ear: a small audio model trained only on synthetic guitar

Pipeline: `video_tabs/synth.py` (waveguide guitar, player, amp) -> `make_data.py` -> `train.py` -> ONNX -> `video_tabs/ear.py`
(features, decoder). `evaluate.py` compares methods, `tune.py` sets the decoder on dev, `final.py` runs frozen settings on
the held-out clips (once per candidate), `errors.py` says what kind of mistakes are left.

All numbers: F1 of notes with the right pitch within 80 ms. `gt_*` are measured labels (Guitar-TECHS); the named clips are
Astra's opinion. dev = killshot, reflections, gt01-06; test = the rest. Mean = mean over the column groups.

## A bug that changed the baseline

`bp.py` told basic-pitch's note and onset maps apart by density. On dense, sustained takes the guess was wrong and they were
swapped (gt02: F .02, really .84). The "basic-pitch hears only 8-17 % on zeher/reflections" result came from this. Read by name,
it is a strong baseline, and better than salience on nearly everything.

## Dev

| method | mean | killshot | reflections | gt_di | gt_amp | gt_mix |
|---|---|---|---|---|---|---|
| salience + Viterbi + articulate | .514 | .745 | .626 | .394 | .391 | .413 |
| basic-pitch, base.py, .6 | .730 | .745 | .645 | .731 | .766 | .762 |
| basic-pitch, base.py, .7 | .792 | .832 | .740 | .795 | .810 | .781 |
| basic-pitch, our decoder (tuned) | .820 | .838 | .776 | .844 | .839 | .802 |
| ear a1 alone (tuned) | .821 | .819 | .800 | .834 | .830 | .821 |
| ear a1 + basic-pitch | .853 | .855 | .826 | .875 | .875 | .835 |
| ear a2 alone (tuned) | .837 | .794 | .795 | .880 | .884 | .834 |
| **ear a2 + basic-pitch** | **.858** | .844 | .810 | .895 | .894 | .846 |

## Test, one run, settings frozen on dev (a2)

| method | mean | zeher_yt | zeher_ig | avivi_g1 | avivi_g2 | gt_di | gt_amp | gt_mix |
|---|---|---|---|---|---|---|---|---|
| salience | .481 | .620 | .748 | .370 | .277 | .436 | .445 | .470 |
| basic-pitch, base.py, .7 | .583 | .612 | .723 | .257 | .205 | .770 | .764 | .748 |
| basic-pitch, our decoder | .611 | .667 | .752 | .258 | .217 | .818 | .806 | .757 |
| **ear a2 alone** | **.717** | .826 | .895 | .539 | .505 | .791 | .786 | .674 |
| ear a2 + basic-pitch | .712 | .829 | .872 | .452 | .376 | .847 | .843 | .769 |

## Models

| | steps | takes | parameters | time on the M1 Pro |
|---|---|---|---|---|
| a1 | stopped at ~900 of 1200 (memory pressure); step-800 weights | 600 x 30 s | 376 k | ~14 min |
| a2 | 2400, batch 8, averaged weights | 1500 x 30 s | 376 k, 1.5 MB ONNX | ~20 min |

a2 changed the data and the training together (gain ripple, louder leakage, uneven chords, holes in the spectrum, averaged
weights, more steps), so which of them helped isn't known.

## What doesn't work yet

- Quick bends: when the bend starts with the attack, the note is reported a semitone high (3 of killshot's 13 misses).
- A separated guitar with holes in it (gt_mix): recall .55 on test, .75 on dev.
- Same-pitch re-picks: missed under distortion, invented in reflections.
- Palm-muted riffs (avivi): twice basic-pitch, still only .5.
- Fusing helps on polyphonic truth clips and hurts on avivi, where basic-pitch is nearly deaf.
- Fusion with salience wasn't tried: alone it is far behind everything else.

## Data notes

Leakage is taken from Cambridge-MT multitracks (r4/cmtx: vocals, drums, bass), not from MUSDB: MUSDB's 12 songs
on this Mac are all backings of the evaluation mixes. No tab files were used; note patterns are generated.

# Stage 2: ear b1

More legato, bends that start with the attack, sixteenth chugs, stronger separator holes; two more outputs (slide arrivals, and
"this fret is being bent"); notes carry `how` and bends a `peak`. 4000 takes, warm start a2 -> s1 -> b1, 20 000 steps (2.6 h).

Dev, each method at its own tuned settings:

| method | mean | killshot | reflections | gt_di | gt_amp | gt_mix |
|---|---|---|---|---|---|---|
| a2 alone | .837 | .794 | .795 | .880 | .884 | .834 |
| **b1 alone** | **.859** | .864 | .836 | .883 | .875 | .837 |
| a2 + basic-pitch | .858 | .844 | .810 | .895 | .894 | .846 |
| **b1 + basic-pitch** | **.884** | .906 | .872 | .903 | .890 | .850 |

Held-out, second and last read (a2's row is from the first; b1's settings were committed before the read):

| method | mean | zeher_yt | zeher_ig | avivi_g1 | avivi_g2 | gt_di | gt_amp | gt_mix |
|---|---|---|---|---|---|---|---|---|
| a2 alone | .717 | .826 | .895 | .539 | .505 | .791 | .786 | .674 |
| **b1 alone** | **.762** | .874 | .870 | .640 | .584 | .826 | .827 | .711 |
| a2 + basic-pitch | .712 | .829 | .872 | .452 | .376 | .847 | .843 | .769 |
| b1 + basic-pitch | .759 | .855 | .887 | .597 | .526 | .845 | .843 | .756 |

Notes:
- The generator changes were aimed at weaknesses the first held-out read had shown (avivi's riffs, gt_mix), so the second read is
  not fully blind.
- Control: the same short run on the old data gave .835 on dev, the new data .839, a2 .838 (same decoder). The new data is no worse;
  the gain came with the long run.
- More training is not better. The synthetic score rose to the end (.93 -> .96) while gt_mix fell from about step 4000
  (threshold .5: .868 -> .824). Step 12 000 was picked on dev out of six checkpoints.
- `how` against labels on 48 synthetic takes, notes found: hammer 253/291, pull 201/233, slide 249/259, bend 93/97. Against Astra's
  symbols (killshot, reflections): bend 4/5, slide 31/43, hammer 6/14, pull 1/8; it says "slide" 74 times where Astra writes 46.
- The defaults of `ear.transcribe` are tuned for b1; with a2 they cost about .01 on dev.

# Stage 3: held notes (c1, not adopted) and listening together (adopted)

`exp_wrong.py`: b1 hears held notes twice (reflections: 11 of 27 wrong notes) and also misses real repeats (killshot finds 9 of 14), so
no single threshold fixes both. c1 = b1 + 5000 steps with 1600 more takes of held notes, repeats and separator dropouts
(`make_data.py e 1600 60000000 held`) and three times the cost on those mistakes (`train.py --repeats 3`).

| dev, own tuned settings | mean | killshot | reflections | gt_di | gt_amp | gt_mix | false repeats (reflections, gt_di, gt_amp) |
|---|---|---|---|---|---|---|---|
| b1 | .859 | .864 | .836 | .883 | .875 | .837 | 11, 25, 20 |
| c1, step 5000 | .850 | .848 | .860 | .881 | .878 | .782 | 6, 12, 12 |
| best of 6 weight blends | .862 | .880 | .869 | .877 | .879 | .804 | 9, 8, 9 |
| b1 + basic-pitch | **.884** | .906 | .872 | .903 | .890 | .850 | |
| b1 + c1 + basic-pitch | .881 | .891 | .888 | .906 | .890 | .831 | |

c1 does what it was made for and loses notes in separated stems (gt_mix), so it stays out: the generated dropouts are not what a
real separator does. Next try: train on generated guitar that really went through the splitter.

basic-pitch is nearly deaf on muted low riffs. `fuse="auto"` lets it in only when its median certainty about the ear's notes is
over .5 (`exp_gate.py`): .33 and .38 on avivi's guitars, .66 or more on the 36 others. It helps 28 of those 36 and costs at most
.02 on the rest. The rule was drawn with avivi in view, so avivi no longer tests it.
