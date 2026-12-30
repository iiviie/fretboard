# Chords by ear: the third exam

New songs for the second exam's question, score and marks: may the chords of a new song, which nobody has checked, be shown to a beginner? It is for the listener frozen at `207fdba`.
Everything in `../exam2` is used as it stands (`marks2.json` sha256 725d5920…, `score2.py` 30d21770…). The maker of this exam built no listener, ran none and read no output of one on these songs.

| file | |
|---|---|
| `PLAN.txt` | how the songs are drawn; pushed before anything was drawn |
| `draw.py` | the draw |
| `same_tune.py` | are two MIDI files the same tune, in any key, at any pace? |
| `neutral.py` | names that say nothing; the truth in a folder of its own; the list of fingerprints |
| `SEALED.txt` | what is in it, and its fingerprint |

    python ../exam2/score2.py X/truth OUTPUTS --odd OUTPUTS --sealed --marks ../exam2/marks2.json        # once

The listener gets `X/listen/listen.json` and nothing under `X/truth` or `X/build`. Songs and wrong inputs are mixed, under names like `7b7ea9e37a37`.

## What is in it

| | power chords | riffs | plain | second exam |
|---|---|---|---|---|
| made-up | 36 | 24 | 28 | the same |
| real songs' notes (Lakh, CC BY 4.0), our instruments | 44 | 40 | 36 | the same |
| real songs' notes, studio instruments (Slakh2100, CC BY 4.0) | – | – | 7 | the same |
| a real guitarist alone | **none** | **none** | **none** | 8, 6, 84 |
| together | 80 | 64 | 71 | 88, 70, 155 |

215 songs, 261 minutes, 10,266 chords; and 56 wrong inputs: 14 each of speech, drums, noise, a tune alone.

## What it can't say: a real guitarist is missing

All 140 clips of EGDB with chords in them were in the second exam. Nothing else was found that has a real hand on real strings, the notes written down, a clear licence and nothing used already:

| | why not |
|---|---|
| GuitarSet (CC BY 4.0) | its 180 recordings with chords were taught from |
| Guitar-TECHS (CC BY 4.0) | its chords were taught from (by the "second opinion"); its music is another project's sealed part |
| GuitarDuets (CC BY 4.0) | notes only for the synthetic half |
| GOAT | the page says CC BY 4.0, but holds only the paper; the sound on request |
| GAPS | non-commercial (CC BY-NC-SA), research only by its own page, and "MIT" on another |
| IDMT-SMT-Guitar, -Chords | non-commercial, no derivatives |
| EGDB-PG (CC BY 4.0) | the clips of EGDB again, through other amplifiers |
| Five guitar dataset, Larynx singer-songwriter set (CC BY 4.0) | no notes; records of known songs |

So **2 of the 30 MUST marks can't be judged: `player all/right` and `player all/firm`**. The score, unchanged, prints both as "NOT reached … –": that is no result, neither passed nor failed. The other 28 are judged. A listener that
reaches all 28 has passed on made-up songs and on real songs' notes through instruments that are not the real ones; nobody may then say that it passed for a real guitar, or passed the whole exam.

It also shifts the marks over all sets: `all plain/…`, `all/…` had 84 plain clips of the guitarist among 155. They were the hardest plain songs for the frozen listener by its maker's own count (79 % right against 87 on real
songs' plain notes), so these marks are **easier to reach here**. With 71 plain songs instead of 155 they are also less sure: 3 bad ones of 60 shown are 5 %, and may stand for up to 12.

## Nobody chose the songs, and none was used before

- The salt is sha256(frozen commit + a secret). The secret's fingerprint was pushed before the draw (`PLAN.txt`). Made-up songs come out of the salt; the others are the first in the order of sha256(salt + name).
- Lakh: of the 10,282 songs looked at for the second exam, 5,450 on the sealed side were unused (63 with power chords, 106 riffs, 5,281 plain). No song used before is in; nor one with such a title, whoever plays it, nor one that shares
  its tune. 8 were passed over for the tune (one may only be a likeness by chance), none for the title.
- `same_tune.py` compares turns of ten steps in every part. Of 248 pairs of files with one title it finds 82 % (some of the rest are other songs of that name, or written out quite differently); of 61,256 pairs with different
  titles it calls 10 the same. So a cover under another title could slip through about once in five times.
- Slakh: of 1,167 tracks on the sealed side the first seven that fit; 2 passed over for the tune, 6 refused by the second exam's own program (parts that bend, notes that settle nothing).
- The made-up ones come from the same maker the listener was taught with, by other dice. Of 88, 33 share more than 3 % of their short turns with some earlier made-up one, at most 25 % where more than a handful are shared: stock figures,
  not songs. They ask whether that maker's writing is understood, not whether music is.
- The networks the listener stands on learnt from people's labels over records; some of the songs behind Lakh's notes may be among them, as in the second exam. Not this sound of them.
- Wrong inputs: eight new texts for the speech; nine clips of six real drummers from Groove (Google, CC BY 4.0; an electronic kit), five of our own drummer; four singers from VocalSet (CC BY 4.0); four guitar solos from GuitarSet
  that were not used before (the chords they were played over were taught from, by other recordings); the rest made anew. MUSDB18's drums and voices, which the second exam had, are used up. The speech is by the same machine voices as before.

## Was the truth checked?

- `../exam2/test_exam2.py`: all pass. The programs that read chords from notes are the second exam's, checked there against another program's word.
- Made-up songs: writer and reader of the notes agree in 99.9 % of the time that is asked.
- The notes against the sound, by the measure of `goes.py`, all 215 songs: 0.40 at the lowest, 0.56 to 0.64 in the middle of each kind (0.3 is where notes belong to another clip). No chord runs past the end, no recording is silent.
- The truth itself handed to the score: 100 on every one of the 215 songs, and every mark but the guitarist's two reached. Guessers: the key's chord all along 17 to 24 %; the right roots all told as power chords 9 % on plain songs; thirds by coin 64 and 65 % over
  power chords and riffs.
- Nobody has listened to the songs or read a truth file by eye.
