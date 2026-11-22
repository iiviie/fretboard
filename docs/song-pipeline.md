# Song pipeline

Any song the app handles should be lined up to the standard of the two polished songs, with no one watching, or clearly say it couldn't be. A bad result shown as good is the worst outcome. A plain "couldn't sync this" is acceptable.

Milestone 1 (this) measures and judges what today's choices produce. It repairs nothing. The next milestone adds repairs; see the end of this page.

## Recipe and report

Each song has one id, `trackIdFor(artist, title)` from `server/audio.ts`. Its chords view, tab view, recording and stems all share that id. Each song has two committed files. Both hold only links, ids, numbers and decisions, never lyric or tab text.

- **`data/songs/<id>.recipe.json`**: every input and decision, pinned. It holds:
  - the requested and canonical names;
  - the reference sources, with every length they gave and what each one is;
  - the recording: URL, sha256, why it was chosen, and every SoundCloud candidate with its findSource score;
  - the chord sheet: UG URL, version, content hash, capo, tuning, sounding shift and where the shift came from;
  - the tab: Songsterr or flat.io id, revision, part, voice or instrument, tempo scale, and which stems the aligner reads;
  - the tool versions;
  - any links the requester gave.

  The type and the JSON schema are both in `server/pipeline/recipe.ts`, versioned by `pipeline`.
- **`data/songs/<id>.report.json`**: what a build measured. Each stage has:
  - a status (`pass`, `warn`, `fail` or `skipped`);
  - every measurement;
  - its gates, each with value, threshold, verdict, hard or soft, why, and any caveat;
  - one sentence a user could read;
  - its time in seconds;
  - `blockedBy` when the stage itself was fine but the recording failed.

  The report also has an overall verdict, `builtAt`, the recipe hash, and the tools: pinned, actual, mismatches, and what is still not deterministic.

**Resolve** (`server/pipeline/resolve.ts`) may search, compare and choose. **Build** (`server/pipeline/build.ts`) is a pure function of the recipe: it never searches, ranks, or reads the clock to decide anything.

## Stages and gates

All thresholds live in `server/pipeline/thresholds.ts`, each with the songs that justify it.

- A **hard** gate that fails makes the stage fail.
- A **soft** gate that fails, or any gate that couldn't be measured, makes it warn.
- A soft gate may carry a **caveat**: `beats` (the beat display is unreliable), `drift` (a source changed since the recipe) or `weak` (inside a warning band). If a stage's only failures carry caveats, its result is still usable.

The evidence column refers to the recon of six songs: Wicked Game, First Love / Late Spring, Aerials, The Man Who Sold the World, Never Too Late and Iss Tarah.

### reference

| gate | threshold | evidence |
|---|---|---|
| independent sources | at least 2 sources know a version (soft) | – |

The stage keeps every **known version** of the song separately: Songsterr's tempo-map length, YouTube uploads (official ones, or a length two uploads share), and MusicBrainz lengths on official releases. A song exists in several cuts (Aerials: album 235 s, video 244 s), so the versions are never averaged.

### recording

| gate | threshold | evidence |
|---|---|---|
| matches a known version | within 2% of one; `matchedVersion` recorded | Aerials matches the official video (−0.2%). Never Too Late's sped-up copy (−5.6%) and the Iss Tarah remix (−37%) match none. |
| tuning offset | below 0.12 semitone | Right recordings 0–0.10; the sped-up copy 0.19 |
| loudness; longest gap inside | ≥ −35 dBFS; ≤ 10 s | sanity |
| clipped samples | ≤ 0.05 (soft) | Lossy decodes of loud masters measure 0.003–0.033 |
| same file as recipe | sha256 (soft, drift) | – |

The recording's final verdict is decided after the chords and tab are measured (`server/pipeline/judge.ts`, `finalizeRecording`):

- **ok**: matches a known version and is in tune.
- **ok-unlisted-cut**: matches no known version, but all four of these hold:
  - it is in tune;
  - it is within 8% of the nearest version;
  - no other hard gate failed;
  - the chords pass every hard gate at the declared shift, OR the tab passes every hard gate.

  The evidence that cleared it is recorded in `clearedBy`. Nirvana's 209.9 s (−3.2%) is cleared by both. Being in tune and close is not enough on its own.
- **unverified**: no known version, or only one source.
- **fail**: anything else.

### chords

| gate | threshold | evidence |
|---|---|---|
| scan best = declared shift | equal, mod 12 | Aerials +3 and Nirvana −1 fit only at their declared shift. Never Too Late and Iss Tarah fit best elsewhere. |
| scan margin | pass ≥ 0.03; warn 0.02–0.03; fail < 0.02 | Good songs 0.036–0.111; Iss Tarah 0.011. Wicked Game's 0.036 (its runner-up is a fifth away) makes this the gate most likely to false-fail a good song. |
| fit − evenlySpread | ≥ 0.12 | Good 0.13–0.25; wrong ≤ 0.10 |
| spot checks of 8 changes: chord ranked first; bass right | ≥ 6 each | Good 7–8; wrong 1–4 |
| tempo vs reference bpm | ≈ 1 (±4%) passes; ½, 2, ⅔ or 3⁄2 warns (caveat `beats`); anything else fails | Aerials 107.7 against 159 is ≈ ⅔ |
| sheet unchanged | content sha256 (soft, drift) | – |

How the chords are measured:

- The sheet is parsed with the app's own parser.
- The **declared sounding shift** is capo + tuning offset (`server/pipeline/sheetShift.ts`). It comes from UG's fields, else from header phrases such as "Tuning: Eb", "half step down" or "capo 3".
- `scripts/sync.py` runs at the declared shift and at 0 (today's behaviour; reported under `atShiftZero`).
- `scripts/probe.py chordscan` runs the same aligner at all 12 shifts and spot-checks 8 changes.

### tab

| gate | threshold | evidence |
|---|---|---|
| instrument part: beat grid locked; onsetWithin60ms | locked; ≥ 0.7 | Wicked Game 0.80, Nirvana 0.89; Never Too Late's wrong copy 0.16 |
| voice part: sungPitchMatch | ≥ 0.6 | First Love 0.73 |
| tab inside the recording | first bar ≥ −2 s; last bar ends ≤ length + 2 s | Wicked Game's bass part sits at 34–320 s of 290 s and fails |
| span vs the tab's own tempo-map length | within 10% (soft, Songsterr only) | – |
| aligner crash | a `fail` with the real message, never a crash of the build | Aerials: `TypeError: cannot unpack non-iterable NoneType` |
| same revision as recipe | soft, drift | – |

### stems

| gate | threshold | evidence |
|---|---|---|
| 6 Demucs stems + the 10-channel mixer file; same sample count; lag | present; equal; 0 | all six songs |
| residual of the six stems' sum | pass ≤ −15 dB; warn up to −8 dB; fail above | Five songs −20 to −26 dB; First Love −14.8 (warn) |

The mixer's "other" is the original minus the four named stems, so its full mix is exact whatever the residual. The residual measures how cleanly Demucs separated.

### Overall

- `chords` and `tab` (one verdict each):
  - `synced`: the stage passed, or only caveated gates warned, and the recording didn't fail.
  - `synced-beats-unreliable`: as `synced`, but one of the caveats is `beats`.
  - `unsynced`: otherwise.
  - `none`: there was nothing to sync.
- `recording`: `ok`, `ok-unlisted-cut`, `unverified`, `fail` or `none`.
- `stems`: `ok` or `none`.
- A failed recording makes everything after it unsynced. Stages that passed on their own are then listed in `overall.blocked`, so a repair redoes the recording, not them.

### Current verdicts

| song | chords | tab | recording |
|---|---|---|---|
| Wicked Game | synced | synced | ok |
| First Love / Late Spring | synced | synced | ok |
| Aerials | synced-beats-unreliable | unsynced (sync.py crash) | ok |
| The Man Who Sold the World | synced | synced | ok-unlisted-cut |
| Never Too Late | unsynced | unsynced | fail |
| Iss Tarah | unsynced | none | fail |

Run `npm run song -- report` for every number.

## Adding a song

```bash
npm run song -- resolve "Artist" "Title" [--chords <UG url>] [--tab <songsterr or flat.io url>]
npm run song -- build <id>          # prints the gate table; writes data/songs/<id>.report.json
npm run song -- report [<id>…]      # songs side by side, one row per gate
npm run song -- build <id> --tab-part <n> --out <file>   # throwaway: another Songsterr part, not saved as the song
```

Commit both files under `data/songs/`. `resolve` uses today's rules:

- **Recording:** the cached one, else `findSource`'s pick.
- **Chords:** the UG search row that is this artist and title (`src/lib/sheetMatch.ts`), best version by rating × votes. The learning list's links win for its songs.
- **Tab:** Songsterr's same-artist, same-title song and its popular guitar part.
- **Reference:** Songsterr's tempo map, YouTube search metadata (never audio: YouTube blocks downloads here, and nothing tries to get around that), and MusicBrainz (with a generic User-Agent).

Probe results are cached in `.cache/pipeline/<id>/`, and aligner results share the app's `.cache/sync/`. A rebuild after a threshold change takes seconds; a first build takes about 20 s per song, plus about 30 s if Demucs has to split.

## Still not deterministic

Every report lists these under `tools.nondeterminism`:

- Demucs uses `--shifts 1` (a random offset), and MPS and CPU give slightly different stems.
- numpy, scipy, numba and the Python patch version are not pinned in the uv environments.
- A SoundCloud re-download may be re-encoded. The sha256 is checked.
- Songsterr and flat.io serve only their latest revision. The revision is checked but older ones can't be fetched.
- UG sheets can be edited. The content hash is checked.
- ffmpeg and yt-dlp are whatever Homebrew has.
- The aligner's cache key includes the checkout's absolute path.

## Repairs (next milestone)

Rules for every repair:

- A repair changes the **recipe**, recording what it tried and why: a new field or a changed `shiftSource` / `chosenBecause`.
- After a repair, the build runs again unchanged.
- Never hide a gate.
- Re-measure only the stages a repair touches. `overall.blocked` names the stages that only need a new recording.

### By failing gate

**recording: matches a known version / tuning**

- Try the other SoundCloud candidates in the order findSource ranked them.
- Pre-filter by duration against `reference.knownVersions`: candidate durations are known before downloading. Then download, probe, and keep the first that passes.
- Already exposed: `recipe.recording.candidatesConsidered` (title, uploader, URL, duration, score, rejection), `knownVersions()` / `matchVersion()` in `server/pipeline/reference.ts`, and the `recording` probe kind.
- Missing: a download-to-a-temporary-id step, and the `--audio` requester link (rejected unless already cached today).
- Expected outcomes: Never Too Late's recon candidate #8 (206 s, tuning 0.04) should pass. Iss Tarah has only remixes on SoundCloud and should end as "couldn't sync this".

**chords: scan best = declared shift**

- When the declared shift loses, set `soundingShift` to the scan's best shift with `shiftSource: 'scan'`, but only if:
  - the margin passes;
  - fit − even and the spot checks pass at that shift.
- Already exposed: `chords.measurements.scan.fits` (all 12), `bestShift`, `secondShift`, `margin`, spot checks for the declared shift, 0 and the best shift.
- The spot checks for the best shift are always computed and sit in `chords.measurements.spots`, keyed by shift.

**chords: tempo vs reference (wrong metrical level)**

- Re-derive the beat grid at the reference bpm, for example a beat tracker started at the reference tempo, or by subdividing the grid.
- Already exposed: `chords.measurements.tempo` (aligner bpm, reference bpm, ratio, nearest simple ratio) and `reference.bpm` (Songsterr's main tempo).

**chords: margin, fit − even, spot checks**

- Try other UG versions of the same song: `getTab(url).versions`. The candidates are the rows `appChordsPick` grouped in `server/pipeline/select.ts`.

**tab: aligner crash, or beat grid / onsets**

- Aerials crashes because `scoreFromSongsterr` takes the bpm of the first tempo marker (74 for a 4-bar intro, while the song is ~160). The aligner then finds no tempo candidate.
- The repair sets `tab.tempoScale` (already in the recipe, used by `notesRequest()` in `build.ts`) from the tempo map's main bpm, `reference.bpm`, or sends the main bpm.
- Recon: the same request with bpm 160 runs without crashing and reaches onsetWithin60ms 0.76, but the beat grid still doesn't lock (the record's tracker says 108). This repair goes together with the beat-grid one.
- Already exposed: `tab.measurements.quality`, `ownLengthSec`, `notatedBpm`, and the recording's `matchedVersion`. A different cut than the tab's means an offset or extra intro is expected.

**tab: inside the recording**

- Constrain the beat-grid offset search so the tab fits inside the recording.
- Regression case: Wicked Game's bass part (Songsterr 9797 part 6), which sits at 34–320 s of a 290 s recording.
  - The automated test is `tab placement` in `server/pipeline/pipeline.test.ts`. It uses the measured numbers, needs no network, and fails the gate.
  - The full rebuild is `npm run song -- build chris-isaak-wicked-game --tab-part 6 --out /tmp/wg-bass.json`. It needs network for Songsterr; the aligner result is cached.

**stems: residual warn**

- Nothing to repair for the mixer.
- A re-split with `--shifts > 1` might separate more cleanly, at a cost.

### Copies to replace with exports

Each copy below is marked `TODO(pipeline)` in the code.

- `server/pipeline/run.ts`:
  - `run()`, `PY`, `DEMUCS_ENV` and `BIN_PATH` are copies from `server/audio.ts`.
  - `runSync()` copies `server/audio.ts` `sync()` but takes the stems choice as a parameter instead of using whatever files exist. Export a stems-parameterised `sync()` from `server/audio.ts` and make the app's call pass its own choice.
- `server/pipeline/select.ts`:
  - `scoreCandidates()` / `findSourcePick()` / `REJECT` copy `findSource`'s scoring in `server/audio.ts`. Split `findSource` into search + score, and export the score.
  - `ugScore` / `viewLabel` and the grouping in `appChordsPick()` copy `score` / `viewLabel` / `groupHits` in `src/components/SearchPage.tsx`. Move them to `src/lib`.
- `server/pipeline/build.ts`: `notesRequest()` copies the note-request builder in `src/components/ScorePage.tsx`. Move it to `src/lib` (for example `src/lib/track.ts` beside `chordSyncRequest`).
- `server/pipeline/build.ts` (`recordingStage`): downloading a pinned URL repeats `ensureTrack`'s yt-dlp call. Export a "download this URL to this id" helper from `server/audio.ts`.

### Not built at all yet

- A request form, and API routes for resolve and build.
- The app using the verdicts. Today the UI shows every sync as if it were good; it should show `unsynced`, `synced-beats-unreliable` and `ok-unlisted-cut` honestly.
