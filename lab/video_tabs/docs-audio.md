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

- Quick bends: when the bend starts with the attack, the note is reported a semitone high (4-5 of killshot's 13 misses).
- A separated guitar with holes in it (gt_mix): recall .55 on test, .75 on dev.
- Same-pitch re-picks: missed under distortion, invented in reflections.
- Palm-muted riffs (avivi): twice basic-pitch, still only .5.
- Fusing helps on polyphonic truth clips and hurts on avivi, where basic-pitch is nearly deaf.
- Fusion with salience wasn't tried: alone it is far behind everything else.

## Data notes

Leakage is taken from Cambridge-MT multitracks (r4/cmtx: vocals, drums, bass), not from MUSDB: MUSDB's 12 songs
on this Mac are all backings of the evaluation mixes. No tab files were used; note patterns are generated.
