# The second exam: the judge

| file | |
|---|---|
| `blind.py` | gives a listener the recordings under names that say nothing |
| `after.py` | what `../score2.py` doesn't print of an opened part: a line a song, two listeners side by side, the shown songs from the worst up |
| `catalogue2.py` | the first judge's rule for one song of the catalogue, put to the chords that would be shown (those told under 0.5 are gaps on the page) |

Heard: `ear-chords-b` ac8324f (the mended listener) and deb608a without the ISMIR 2019 networks (the one before). The sealed part was opened on 2026-12-29, once for each: 313 songs,
11,568 chords, 56 wrong inputs. It is open from now on: a next listener needs new songs.

**The mended listener does not pass.** It reaches 18 of the 30 MUST marks (the one before: 6) and 8 of the 12 SHOULD marks (5). No new song may be shown chords by ear.

In % of the time, mean over songs; in brackets where 95 of 100 draws of the songs fall:

| | songs | before | mended | better by |
|---|---|---|---|---|
| power chords | 88 | 64 (59–69) | 83 (79–85) | +18 (+14 to +23) |
| riffs | 70 | 53 (47–59) | 78 (75–81) | +26 (+20 to +31) |
| plain | 155 | 80 (77–83) | 80 (77–82) | −1 (−2 to +1) |
| all | 313 | 70 (67–72) | 80 (78–82) | +11 (+8 to +13) |
| shown, by its own rule | | 220, 66 of them bad | 187, 12 of them bad | |

What it misses:

| MUST | mark | reached |
|---|---|---|
| bad songs among the shown (under 70 % right) | at most 5 | 6.4 (12 of 187; may be up to 10) |
| bad ones among the riffs shown | at most 10 | 12.5 (5 of 40; up to 25) |
| what is shown is right | 88 | 86.8 (85–88) |
| plain songs shown | 70 | 63 (97 of 155) |
| made-up plain songs: right / by the first exam's measure / changes found | 90 / 90 / 90 | 85 (80–90) / 86 (81–91) / 82 (76–88) |
| made-up power chords: by the first exam's measure / changes found | 90 / 90 | 88 (85–91) / 79 (72–85) |
| real songs' notes: right / changes found | 80 / 80 | 79.5 (77–82) / 74 (70–78) |
| chords under a second in riffs | 60 | 57 (50–64) |

Missed among the SHOULD: key of made-up songs 82 (85), after a key change 65 (80), slash basses there 64 % of 282 s (75), riff changes placed tightly 58 (60).

Reached, but by less than their range or luck: riffs right 78 (75–81; mark 75), made-up power chords right 87 (84–90; 85), bad ones among the power-chord songs shown 8 (4 of 50; up to 17;
mark 10) and the plain ones shown 3 (3 of 97; up to 8; mark 5), one shown song under half right (1 of 187; mark 1 in 100).

Reached clearly: a wrong third over a power chord fell from 30 to 2 % of that time; what is told with 0.9 and more is right 93 % of the time (before 82); no speech, drums, noise or tune alone is
shown (0 of 56). The first exam's real songs again: 88 (84–92) by time on 19 songs, and none of the 18 shown falls under that exam's floor.

## What is still wrong

- **It can't tell well enough which songs it heard badly.** Asking for more sureness doesn't mend it: at 0.80 instead of 0.75 bad songs are 4 % (6 of 150) and what is shown is 88 right, but only
  53 % of the plain songs are left. No threshold reaches these marks together. (Looked at afterwards, on opened songs: no proof of anything, and not a setting to take.)
- **Soft thirds.** "C5" is told where a quieter instrument plays the third. If that were forgiven, 7 of the 12 bad songs would be at 70 % or more, and 5 of 187 bad. It isn't forgiven: the marks were written
  so on purpose. 14 songs that were 80 % right before no longer are, 11 of them shown.
- **Chords told where none is played**, only a tune: 19 % of the time in one shown song, 12 in another. Elsewhere it is rare (57 of 409 s without a chord, all shown songs).
- **Crowded, quickly moving harmony** (one ballad with a chord or two a second): 56 % right, and shown with a sureness of just 0.75.
- **Very short recordings** (3 s and less) end it with an error, and in a list nothing after them is heard. A broken sound file or part does the same.
- Memory grows with length: 0.85 GB for a minute and a half, 1.2 GB for four minutes (mark 1.5), 1.6 for seven, 2.2 for twelve.

Bent on purpose (two open songs, 98 and 99 % right as they are): mono, one side only, 8 kHz, small MP3 and Opus, clipped, no parts, no bass part, no harmonic part: 94 to 99. 40 dB quieter 98 and 93,
60 dB quieter 97 and 84 (that one it hides). Parts that are silent, or half as long as the song: hidden. The same recording twice gives the same file. Capo and shapes sound the
chords told in all of 2,618 cases.
