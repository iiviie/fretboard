# The third exam: the judge

| file | |
|---|---|
| `HEARD.txt` | the fingerprints of what both listeners said, pushed before the truth was opened |
| `turn.py` | lets a frozen listener hear a list without network and without being able to read the truth |
| `luck.py` | how much of each mark is luck: the songs drawn again, the marks asked again |

`../../exam2/score2.py`, `marks2.json`, `../../exam2/judge/after.py` and `catalogue2.py` were used as they stand.

**The listener frozen at `207fdba` does not pass.** It reaches 26 of the 30 MUST marks. Two are missed, each by one song. Two (the real guitarist's) can't be judged here and count as not reached.
No new song may be shown chords by ear. It is much better than the one before (`ac8324f`: 17 of 30 on the same songs).

## Was the exam sound?

- `marks2.json`, `MARKS2.txt` and `score2.py` are unchanged; the plan was pushed before the draw. All 2,612 fingerprints fit. The secret fits the one promised, and the salt comes from it and the frozen commit.
- Both listeners were taken from git and compared file by file; all nine weights have the checksums of `CHECKSUMS.txt`. Between the code that was pushed before the held-out hearing and the frozen commit only a README differs.
- None of the 271 recordings is among 734 used before (by sha256), no title of the second exam's or the app's comes back, none of the 88 made-up songs has the chords of its namesake there. The tune check was read, not run again.
- The truth itself handed to the score gets 100 on all 215 songs. The notes fit the sound (18 songs by lot 0.40 to 0.76; the three worst shown 0.45, 0.46, 0.46).
- Each listener heard the 271 recordings once. All 542 answers were written, and their fingerprints pushed, before the truth was opened (2026-12-30, 15:17), once for each. The songs are open from now on.
- The secret was `1790453a1958e8ba0a9954723f21415ada57668e181a1b2ee57d65f01dc32686`.

## What came out

In % of the time, mean over songs; in brackets where 95 of 100 draws of the songs fall:

| | songs | `ac8324f` | `207fdba` | better by | shown | under 70 % right among them |
|---|---|---|---|---|---|---|
| power chords | 80 | 82 (80–85) | 90 (88–92) | +8 (5 to 10) | 61 | 4 |
| riffs | 64 | 79 (75–82) | 87 (83–90) | +8 (5 to 11) | 43 | 4 |
| plain | 71 | 84 (81–87) | 91 (88–93) | +7 (5 to 9) | 64 | 1 |
| all | 215 | 82 (80–84) | 89 (87–91) | +7 (6 to 9) | 168 (before 137) | 9 (before 19) |
| of them made-up | 88 | 84 (82–87) | 96 (95–97) | +12 (10 to 14) | 86 | 1 |
| of them real songs' notes | 127 | 80 (77–83) | 84 (82–87) | +4 (3 to 6) | 82 | **8** |

| MUST, not reached | mark | reached | |
|---|---|---|---|
| bad songs among the shown (under 70 % right) | at most 5 | 5.4 (9 of 168; range 2–10) | 8 would have passed |
| shown songs under 50 % right | at most 1 | 1.2 (2 of 168) | 1 would have passed; the second is 49.5 % right |
| a real guitarist: right; what is told with 0.9 and more | 70; 88 | – | nobody of that kind is in this exam |

**Luck.** With songs drawn again from these, the first missed mark is reached 43 times in 100, the second 40 times. All 28 marks that can be judged are reached 22 times in 100, all but one 43 times.
Reached, but only by luck's width: bad ones among the riffs shown, 9.3 (4 of 43; mark 10; reached in 60 of 100 draws) and among the power-chord songs shown, 6.6 (4 of 61; mark 10; 86 of 100). The bad ones among the plain
songs shown, 1.6 (1 of 64; mark 5), hold in 98 of 100 draws. The 23 others hold in practically every draw.

**The miss is not only bad luck.** 86 of the 168 shown songs come from the maker program it was taught with; one of them is bad. Of the 82 with real songs' notes 8 are bad: **1 in 10 (4 to 18 in 100)**, among their riffs and power chords
7 of 46. The mender's own held-out songs gave 2 bad of 40 for the same kinds. The guitarist, whom the listener's maker measured at 79 % right with 2 bad of 26 shown, would probably have made the marks over all songs harder, not easier.

SHOULD: 11 of 12 (before 10). Missed: the key after a key change, 76 (80). Slash basses are there 88 % of their time (before 52), 7ths 94.

No speech, drums, noise or tune alone is shown (0 of 56).

**The first exam's real songs again** (24, all open): 85 (79–91) by time on 19 songs, mark 80; `ac8324f` had 88 (84–92). 14 shown (before 18), none under that exam's floor. So on real records it is no better, rather a little worse.

## The worst shown songs

Nine shown songs are under 70 % right; the listener thought 0.80 to 0.89 of them right, as it does of many good ones.

- **Eight of nine: mostly the right root, the third left out.** "E5" is told where the band plays E. Where these songs' thirds are left out, that note is about 8 % of what is held there; where they are heard, 23 %. Forgiven, 1 of 168
  would be bad; it isn't forgiven, the marks were written so on purpose, and a beginner would play a chord without its colour.
- One of those eight, the 49.5 % song, also has power chords moving over a bass note: the exam reads both together as one larger chord, the listener tells the upper half by itself.
- **One is simply wrong, 38 %**: quick open chords without thirds; few of the changes found, long stretches told by a wrong root. `ac8324f` had 73 % on it and hid it. Its own estimate was 0.80, just enough.
- No song that was 80 % right before is under 70 now. 86 are better by more than 8 points, 5 worse.
- A stricter limit looked at afterwards on these opened songs, so no proof and not a setting to take: at 0.88 instead of 0.80, 4 bad of 133 shown and 72 % of the plain songs; at 0.90, none of 113, but 66 % of the plain songs (mark 70).

## What the marks don't ask

52 inputs bent out of two opened songs (99 and 100 % right as they are), each by its own call:

- mono, one side only, 40 dB quieter, clipped, 8 kHz, no parts, no bass, no harmonic part, parts half as long, silent or broken: 98 to 100 % right, shown.
- 0.05 to 9 s: an answer, never shown. From 11 s on shown. Silence, an empty file, a text, half a file: hidden, with the reason. A list of nine with six bad ones in it is told to its end. A folder with no recording, called alone, ends with an error, in a list with an answer.
- half a minute of nothing first: 100 %, shown.
- the same file twice, under an odd name, with 2 or 4 threads: the same answer to the byte.
- memory: 0.75 to 0.9 GB for a minute and a half, 1.2 for seven minutes, 1.7 for twelve. Time: 53 s of processor for four minutes of music (before 32).
- chords told where none is played: 28 of 482 s in the shown songs. Capo and shapes sound the chord told in all 2,000 cases.

## The catalogue

The first judge's rule for one song, unchanged, over the same 11 songs, with this one listener for all: 8 may be shown. They are six of the seven that are published (made by the listener `deb608a`), and two that are not. The seventh published song
would go: the listener hides it itself (0.77), telling most of its chords without the third its sheet has.
Of the two new ones, one leans on a sheet that is in doubt. On the six in common it is as right as what is published (against the sheets −1 to +4 points), but leaves out more thirds, in one of them for a fifth of the time. **So nothing speaks for exchanging what is published.**

## Not checked

A real guitarist, a real record with known chords, live recordings; how loud a missing third is to the ear; the tune comparison of the exam's maker; whether the recognisers underneath know records of these songs. Nobody listened to the songs.
