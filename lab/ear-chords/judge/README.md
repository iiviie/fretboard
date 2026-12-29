# Chords by ear: the judge

| file | |
|---|---|
| `MARKS.txt`, `marks.json` | what must be reached before a beginner is shown chords "by ear"; written, and committed, before a sealed song was heard |
| `show.py` | may this one song's chords be shown? from the listener's own answer, without a sheet |
| `odd.py` | speech, drums, silence and the like, which must get no chords; songs off pitch, songs that change key |
| `weigh.py` | what `../score.py` doesn't say: the rule against the truth, how sure, names, thirds over power chords, listeners side by side |
| `referee.py`, `settle.py` | sheet or listener? the bass part's pitch and the notes' strength, by neither listener's ears |
| `catalogue.py` | the marks' rule for one song that has a kept sheet |

Heard: `ear-chords-a` a20d85a (a), `ear-chords-b` deb608a (b), and b without the ISMIR 2019 networks. The sealed songs were opened once for each, on 2026-12-29.
Share of the time right (root and major/minor), sealed songs; in brackets where 95 of 100 draws of the songs fall:

| | mark | a | b | b without ISMIR 2019 |
|---|---|---|---|---|
| made-up songs, 12 | 90 | 92 (88–96) | 94 (91–97) | 94 (90–96) |
| GuitarSet, 10 pieces, 60 recordings | 70 | 84 (74–92) | 84 (75–92) | 82 (73–91) |
| real, by time, 10 | 80 | **79** (63–91) | 83 (71–93) | 83 (70–93) |
| real, by the sheet's order, 10 | 87 | **82** (69–92) | **84** (72–94) | **84** (72–94) |
| its own sheet before every wrong one | 9 of 10 | **8** | **8** | **8** |
| real songs `show.py` lets through; the least right of them | 7; 70 | 8; 73 | 8; 86 | 9; **38** |
| speech, drums, silence, noise shown, of 19 | 0 | 0 | 0 | 0 |

In bold: missed. None reaches every mark. b misses one of the eight: two riff songs, which its own answer marks as unsure and `show.py` hides.
