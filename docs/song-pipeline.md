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

- **ok**: matches a known version and is in tune (or, with no known version at all, `unverified`).
- **ok-unlisted-cut**: matches no known version, but all four of these hold:
  - it is in tune;
  - it is within 8% of the nearest version;
  - no other hard gate failed;
  - the chords pass every hard gate at the declared shift, OR the tab passes every hard gate.

  The evidence that cleared it is recorded in `clearedBy`. Nirvana's 209.9 s (−3.2%) is cleared by both. Being in tune and close is not enough on its own.
- **unverified**: no known version, or only one source; or the requester supplied the recording and it fails its gates (it is used as they asked; the failed gates stay in the report with caveat `requester`).
- **fail**: anything else.
- **none**: no recording qualified (`recipe.recordingNone` says what was found). The chords and tab are then `unsynced`: playable with the synth, aligned to nothing.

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
  - `none`: there was nothing to sync (no sheet, no tab). A sheet or tab with no recording to line it up with is `unsynced`.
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
| Never Too Late | unsynced | unsynced | ok (since R1: the right copy) |
| Iss Tarah | unsynced (no recording) | none | none |

Run `npm run song -- report` for every number.

## Adding a song

```bash
npm run song -- resolve "Artist" "Title" [--chords <UG url>] [--tab <songsterr or flat.io url>] [--audio <link or file>]
npm run song -- resolve "Artist" "Title" --refresh recording   # choose again on purpose (also chords, tab, reference, all)
npm run song -- build <id>          # prints the gate table; writes data/songs/<id>.report.json
npm run song -- report [<id>…]      # songs side by side, one row per gate
npm run song -- build <id> --tab-part <n> --out <file>   # throwaway: another Songsterr part, not saved as the song
```

Commit both files under `data/songs/`. A song that already has a recipe keeps everything it pins: `resolve` re-chooses only what `--refresh` names (or what a new `--chords` / `--tab` / `--audio` link replaces), and `build` never searches. `resolve` uses these rules:

- **Recording:** see *Choosing the recording* below.
- **Chords:** the UG search row that is this artist and title (`src/lib/sheetMatch.ts`), best version by rating × votes. The learning list's links win for its songs.
- **Tab:** Songsterr's same-artist, same-title song and its popular guitar part.
- **Reference:** Songsterr's tempo map, YouTube search metadata (never audio: YouTube blocks downloads here, and nothing tries to get around that), and MusicBrainz (with a generic User-Agent).

Probe results are cached in `.cache/pipeline/<id>/`, and aligner results share the app's `.cache/sync/`. A rebuild after a threshold change takes seconds; a first build takes about 20 s per song, plus about 30 s if Demucs has to split.

## Choosing the recording

`server/sourcePick.ts` (pure, shared with the app) and `server/pipeline/recording.ts`:

1. **Search** SoundCloud (15 results, metadata only).
2. **Filter.** A hit is not the song when it is shorter than 90 s, scores below 0.8 (title words + artist), or its title adds a word that says it is something else. Only what the title adds to the song's own name is judged ("Live Forever" may be the song), as whole words, after Unicode folding (fancy "math" letters, full-width, small capitals, accents), so "Oliver" is not "live" and "edition" is not "edit". The words: remix, flip, remodel, rework, edit, extended, mashup or " x " between titles; sped / speed up / slowed / reverb / nightcore / 8d / bass boosted; cover, tribute, karaoke, instrumental, lo-fi; live, unplugged, session, demo; acoustic, vinyl, "(electric / piano / … version)"; drop tunings; "skip a minute", loops, hours, tutorials; "на русском". Also "Performer - Song (Artist)", another performer credited first. Recon: Wicked Game's "Spyglass - … (Chris Isaak)" is 292 s, the album's length, and would otherwise be ranked first.
3. **Rank** by evidence available before downloading: a listed length within 2% of a known version first, then score, then closeness to the nearest version. A length more than 8% from every known version can't match and can't be an unlisted cut, so it isn't downloaded (a 12-minute medley).
4. **Download and probe** at most 4 in rank order (into `.cache/pipeline/<id>/candidates/`). The first that matches a known version within 2%, is in tune (|offset| < 0.12) and sane is taken. With no known version at all, the first sane, in-tune one is taken and the build calls it `unverified`.
5. **Unlisted cut.** If none passes outright, each probed candidate that is in tune and within 8% of a known version is built (reference, recording, chords, tab) on its own file; one whose chords or tab pass every hard gate qualifies (`clearedBy`). The one with the most evidence, then the closest, is taken.
6. **None.** Otherwise `recipe.recording` is null and `recipe.recordingNone.message` says what was found and how to supply a recording.

Every candidate goes into the recipe with its rank, its listed length's version match, its probe numbers (sha256, length, tuning, matched version) and its decision. The chosen file is installed as the track (`installTrack`), which drops the old file's stems, mixes and aligner results.

**Requester's recording (`--audio`).** A link yt-dlp reads, or a local file (ffmpeg → AAC m4a, like the cache's; the recipe keeps its name and sha256, never its path). A YouTube link fails at YouTube's bot check; `resolve` says so and suggests a file or another site; nothing tries to get around it. The requester's recording is probed and judged like any other, but never dropped: when it fails its gates it is used with verdict `unverified` and the reasons shown.

**The app.** `ensureTrack` plays the recipe's recording when the song has a recipe (downloading the pinned link if the cache holds another file), and none when the recipe found none. A song without a recipe gets the same search, filter, ranking and probe, but no unlisted-cut check (that needs the chords or tab measured): when nothing passes outright, the app finds no recording rather than guessing.

### What the recording gates do NOT prove

The gates establish "a recording of this song at the right speed and key", not "the original artist's recording". A faithful cover at the same length and pitch passes the length and tuning gates, and can pass the chords gates too. Today's only defences against it are the title / uploader filter (another performer credited first, "cover", "tribute"…) and the ranking (the artist as uploader scores higher). A cover titled exactly like the original, uploaded by someone else, would be taken.

The proper fix is audio fingerprinting: Chromaprint's `fpcalc` on the downloaded file, then an AcoustID lookup, which gives a MusicBrainz recording id to compare with the song's. It needs an AcoustID API key and a system package (`chromaprint`), so it is the owner's decision; it is not built.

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

**recording: matches a known version / tuning** — done in milestone 2 (*Choosing the recording*). Never Too Late now has poisxn's 206.0 s copy (tuning +0.04); Iss Tarah has none.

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

### Shared code (no copies)

The pipeline and the app run the same code, so they can't disagree:

- `server/audio.ts`: `run`, `PY`, `DEMUCS_ENV`, `BIN_PATH`, `searchSoundCloud`, `downloadTrack` (one link to one track id) and `syncWithStems` (the aligner with its stems as a parameter; the app's `sync` passes its own choice).
- `server/sourcePick.ts`: how SoundCloud hits are scored and filtered (the app's `findSource` and `resolve`).
- `src/lib/ugSearch.ts`: the search page's `score`, `viewLabel` and `groupHits` (which chords version the app opens).
- `src/lib/track.ts`: `chordSyncRequest` and `notesSyncRequest` (what the chords page and the tab page send to the aligner).

### Not built at all yet

- A request form, and API routes for resolve and build.
- The app using the verdicts. Today the UI shows every sync as if it were good; it should show `unsynced`, `synced-beats-unreliable` and `ok-unlisted-cut` honestly.
