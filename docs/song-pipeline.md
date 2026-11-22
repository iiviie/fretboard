# Song pipeline

Any song the app handles should be lined up to the standard of the two polished songs, with no one watching, or clearly say it couldn't be. A bad result shown as good is the worst outcome. A plain "couldn't sync this" is acceptable.

Milestone 1 measures and judges what today's choices produce. It repairs nothing.

## Recipe and report

Each song has one id, `trackIdFor(artist, title)` from `server/audio.ts`. Its chords view, tab view, recording and stems all share that id. Each song has two committed files. Both hold only links, ids, numbers and decisions, never lyric or tab text.

- **`data/songs/<id>.recipe.json`**: every input and decision, pinned. It holds:
  - the requested and canonical names;
  - the reference sources, with every length and tempo they gave;
  - the recording: URL, sha256, why it was chosen, and every SoundCloud candidate with its score;
  - the chord sheet: UG URL, version, content hash, capo, tuning, sounding shift and where the shift came from;
  - the tab: Songsterr or flat.io id, revision, part, voice or instrument, tempo scale, and which stems the aligner reads;
  - the tool versions;
  - any links the requester gave.

  The type and the JSON schema are both in `server/pipeline/recipe.ts`, versioned by `pipeline`.
- **`data/songs/<id>.report.json`**: what a build measured. Each stage has:
  - a status (`pass`, `warn`, `fail` or `skipped`);
  - every measurement;
  - its gates, each with value, threshold, verdict, hard or soft, and why;
  - one sentence a user could read;
  - its time in seconds.

  The report also has an overall verdict, `builtAt`, the recipe hash, and the tools: pinned, actual, mismatches, and what is still not deterministic.

**Resolve** may search, compare and choose. **Build** is a pure function of the recipe: it never searches, ranks, or reads the clock to decide anything.

## Stages and gates

All thresholds live in `server/pipeline/thresholds.ts`, each with the songs that justify it. They are provisional. A **hard** gate that fails makes the stage fail. A **soft** gate that fails, or any gate that couldn't be measured, makes it warn.

| stage | gate | threshold | evidence (recon of 6 songs) |
|---|---|---|---|
| reference | independent sources | at least 2 sources know a version (soft) | – |
| recording | matches a known version | within 2% of one | Aerials matches the 244 s official video (−0.2%). Sped-up Never Too Late (−5.6%) and the Iss Tarah remix (−37%) match none. |
| | tuning offset | below 0.12 semitone | Right recordings 0–0.10; the sped-up copy 0.19 |
| | loudness, longest inner gap | ≥ −35 dBFS, ≤ 10 s | sanity |
| | clipped samples | ≤ 0.05 (soft) | Loud masters decode to 0.003–0.033 |
| | same file as recipe | sha256 (soft, "drift") | – |
| chords | scan best = declared shift | equal, mod 12 | Aerials +3 and Nirvana −1 only fit at their declared shift. Never Too Late and Iss Tarah fit best elsewhere. |
| | scan margin | ≥ 0.03 | Good songs 0.036–0.111; Iss Tarah 0.011 |
| | fit − evenlySpread | ≥ 0.12 | Good 0.13–0.25; wrong ≤ 0.10 |
| | spot checks (8 changes): chord ranked first, bass right | ≥ 6 each | Good 7–8; wrong 1–4 |
| | tempo vs reference bpm | ratio ≈ 1 (±4%) passes; ½, 2, ⅔ or 3⁄2 warns (beat grid at the wrong metrical level); anything else fails | Aerials 107.7 against 159 is ≈ ⅔ (warn) |
| tab | instrument part: beat grid locked; onsetWithin60ms | locked; ≥ 0.7 | Wicked Game 0.80, Nirvana 0.89; wrong copy 0.16 |
| | voice part: sungPitchMatch | ≥ 0.6 | First Love 0.73 |
| | tab inside the recording | first bar ≥ −2 s; last bar ends ≤ length + 2 s | Wicked Game bass part (34–320 s of 290 s) fails |
| | span vs the tab's own tempo-map length | within 10% (soft, Songsterr only) | – |
| | aligner crash | a `fail` with the real message | Aerials: `TypeError: cannot unpack non-iterable NoneType` |
| stems | 6 stems + 10-channel file; same sample count; lag; residual of the sum | present; equal; 0; ≤ −15 dB | Five songs −20 to −26 dB; First Love −14.8 (a likely false fail) |

How the chords stage works:

- The sheet is parsed with the app's own parser.
- The aligner (`scripts/sync.py`) runs at the **declared sounding shift**: capo plus tuning offset, from UG's fields, else from phrases in the sheet's header such as "Tuning: Eb", "half step down" or "capo 3". It also runs at shift 0, which is what the app does today, so the report shows both.
- `scripts/probe.py chordscan` runs the same aligner at all 12 transpositions and spot-checks 8 chord changes.

The reference stage keeps every **known version** of the song separately (album, official video, the tab's tempo map, MusicBrainz lengths), because a song exists in several cuts. The recording stage records which version it matched.

**Overall verdicts:**

- `chords` and `tab`:
  - `synced` when the stage passed and the recording didn't fail.
  - `synced-beats-unreliable` when the only failure is the beat grid's metrical level.
  - `unsynced` otherwise.
  - `none` when there was nothing to sync.
- A failed recording makes everything after it unsynced. A stage that passed on its own is then listed in `overall.blocked` (`blockedBy: 'recording'`), so a repair knows to redo the recording, not that stage.

## Adding a song

```bash
npm run song -- resolve "Artist" "Title" [--chords <UG url>] [--tab <songsterr or flat.io url>]
npm run song -- build <id>          # prints the gate table; writes data/songs/<id>.report.json
npm run song -- report              # every built song side by side, one row per gate
```

`resolve` uses today's rules:

- **Recording:** the cached one, else `findSource`'s pick.
- **Chords:** the search row that is this artist and title (`src/lib/sheetMatch.ts`), best version by rating × votes. The learning list's links win for its songs.
- **Tab:** Songsterr's same-artist, same-title song and its popular guitar part.
- **Reference:** Songsterr's tempo map, YouTube search metadata (never audio: YouTube blocks downloads here), and MusicBrainz (with a generic User-Agent).

Probe results are cached in `.cache/pipeline/<id>/`. Aligner results share the app's `.cache/sync/`. A rebuild after a threshold change takes seconds.

## Still not deterministic

Every report lists these under `tools.nondeterminism`:

- Demucs uses `--shifts 1` (a random offset), and MPS and CPU give slightly different stems.
- numpy, scipy, numba and the Python patch version are not pinned in the uv environments.
- A SoundCloud re-download may be re-encoded. The sha256 is checked.
- Songsterr and flat.io serve only their latest revision. The revision is checked but older ones can't be fetched.
- UG sheets can be edited. The content hash is checked.
- ffmpeg and yt-dlp are whatever Homebrew has.
- The aligner's cache key includes the checkout's absolute path.

## Not built yet

- Repairs (milestone 2):
  - choosing another recording candidate;
  - taking the sheet's shift from the scan;
  - re-deriving the beat grid at the reference tempo;
  - Songsterr's first-tempo-marker bpm (the Aerials crash);
  - a recording that is a legitimate unlisted cut (Nirvana's 209.9 s fails today).
- Downloading a requester's `--audio` link.
- A request form, API routes, and the app using the verdicts. Today the UI shows every sync as if it were good.
- Shared helpers. `server/pipeline/{run,select,build}.ts` hold marked copies of code from `server/audio.ts` and `src/components/*`, to be exported and imported instead.
