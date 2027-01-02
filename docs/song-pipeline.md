# Song pipeline

Any song the app handles should be lined up to the standard of the two polished songs, with no one watching, or clearly say it couldn't be. A bad result shown as good is the worst outcome. A plain "couldn't sync this" is acceptable.

Milestone 1 measured and judged what the app's choices produced. Milestone 2 (this page) adds repairs, fixed rules that change the recipe only when the measured gates say so, and makes a build repeatable and checkable: `verify` rebuilds a song from nothing and compares.

**Since 2026-12-29** Ultimate Guitar and Songsterr are asked nothing ([sources.md](sources.md)). With them off, a new song resolves from a flat.io link only; a song built from their sheet or tab keeps its recording and its times, and can't be resolved, built or verified again. What is said of them below holds with `READ_ULTIMATE_GUITAR=on` and `READ_SONGSTERR=on` in the environment.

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

All thresholds live in `server/pipeline/thresholds.ts`, each with the songs that justify it. **They were calibrated on these six songs and are not yet validated out of sample**: the songs that set a number are also judged by it. Every report shows each gate's raw value (`npm run song -- report`), so a new song's numbers can be read against the thresholds directly. The evaluation set (`data/eval`, `npm run song -- eval`: see *Evaluation set*) checks outcomes on 17 requests, most of them unseen when the rules were written; it is not used to set thresholds.

- A **hard** gate that fails makes the stage fail.
- A **soft** gate that fails, or any gate that couldn't be measured, makes it warn.
- A soft gate may carry a **caveat**: `beats` (the beat display is unreliable), `drift` (a source changed since the recipe) or `weak` (inside a warning band). If a stage's only failures carry caveats, its result is still usable.

The evidence column refers to the recon of six songs: Wicked Game, First Love / Late Spring, Aerials, The Man Who Sold the World, Never Too Late and Iss Tarah.

### reference

| gate | threshold | evidence |
|---|---|---|
| independent sources | at least 2 sources know a version (soft) | – |

The stage keeps every **known version** of the song separately: Songsterr's tempo-map length, YouTube uploads (official ones, or a length two uploads share), and MusicBrainz recording lengths. MusicBrainz' "official" is a release status, not a mark of the original: it covers compilations, radio edits, re-recordings and DJ mixes as well as the album. Live recordings are left out (unless the song asked for is live), and so are recordings that are part of a DJ mix, megamix or remix compilation (their length is the mix's cut: 99 Luftballons had 72, 111 and 142 s from mixes; Fast Car 242 s from "Afro House Pop"). The rest stay, so with many releases almost any length matches *some* version; that is why only the primary version counts as plain evidence (see *Choosing the recording*). A song exists in several cuts (Aerials: album 235 s, video 244 s), so the versions are never averaged.

### recording

| gate | threshold | evidence |
|---|---|---|
| matches a known version | within 2% of one; `matchedVersion` recorded | Aerials matches the official video (−0.2%). Never Too Late's sped-up copy (−5.6%) and the Iss Tarah remix (−37%) match none. |
| tuning offset | below 0.12 semitone; **soft** (caveat `pitch`: "sits off concert pitch") when the length matches a known version, hard only when it doesn't | Right recordings 0–0.10, and Buckley's Hallelujah album cut 0.14 (it sits off concert pitch). Inside the 2% length window the known versions differ by 1–2% among themselves (±0.2–0.3 semitone of speed), so length can't tell an off-pitch original from a slightly sped copy; every sped copy seen was 5%+ off and fails the length gate (Never Too Late's 0.19 copy at −5.6%, a slowed Mitski – Nobody at +5.3% / 0.12). |
| primary version | a match to the version most sources agree on; a match to a secondary length only is verdict `ok-other-cut` (caveat `edit`) | Hallelujah: 23 MusicBrainz lengths from 253 to 574 s; the primary group (MusicBrainz 413, YouTube 415, Songsterr 420: 3 sources) vs a 256 s radio edit |
| loudness; longest gap inside | ≥ −35 dBFS; ≤ 10 s | sanity |
| clipped samples | ≤ 0.05 (soft) | Lossy decodes of loud masters measure 0.003–0.033 |
| same file as recipe | sha256 (soft, drift) | – |

The recording's final verdict is decided after the chords and tab are measured (`server/pipeline/judge.ts`, `finalizeRecording`):

- **ok**: matches the primary known version (an offset from concert pitch is only a warning then). With no known version at all: `unverified`.
- **ok-other-cut**: matches only a secondary known version (a radio edit, a compilation cut): "a shorter or other edit", never plain ok.
- **ok-unlisted-cut**: matches no known version, but all five of these hold:
  - the upload is the artist's own (or a label's, or the requester's): `provenance` is not `third-party`;
  - it is in tune;
  - it is within 8% of the nearest version;
  - no other hard gate failed;
  - the chords pass every hard gate at the declared shift, OR the tab passes every hard gate.

  The evidence that cleared it is recorded in `clearedBy`. Being in tune and close is not enough on its own, and neither is content: a faithful cover passes every content gate (see *Nirvana* below). A third-party upload that matches no known length stays `fail` (`unlistedCutRefused` says why). No song has this verdict today.
- **unverified**: no known version, or only one source; or the requester supplied the recording and it fails its gates (it is used as they asked; the failed gates stay in the report with caveat `requester`).
- **fail**: anything else.
- **none**: no recording qualified (`recipe.recordingNone` says what was found). The chords and tab are then `unsynced`: playable with the synth, aligned to nothing.

**Whose upload it is** (`recording.provenance`, also in the recording stage's measurements with `uploader` and `uploaderSlug`): `artist` when the uploader's name or account is the artist's (with or without "the", "official", "music", "band"), `requester` for a link or file the requester gave, otherwise `third-party`. `label` is reserved: there is no sound way yet to tell a label's account (Mitski's First Love is uploaded by her label, Double Double Whammy, and reads `third-party`). The app says "uploaded by <name>" for a third-party upload. **A third-party upload's identity is not proven by anything**: the gates make it likely that it is the record at the right speed and key, not that it is the original artist's recording (see *What the recording gates do NOT prove*).

### chords

All numbers below are on the **harmonic stems** (see *Chord repairs*), milestone 2.

| gate | threshold | evidence |
|---|---|---|
| scan best = sounding shift | equal, mod 12 | Aerials +3 and Nirvana −1 fit only at their declared shift. Iss Tarah's remix fits best elsewhere. |
| scan margin | pass ≥ 0.03; warn 0.02–0.03; fail < 0.02 | Good songs 0.056–0.168 (on the full mix: 0.036–0.111); Iss Tarah's remix 0.002 |
| fit − evenlySpread | ≥ 0.12 | Good 0.21–0.36; the remix at its declared shift 0.092; Never Too Late 0.065 |
| spot checks, every change: chord ranked first (share) | ≥ 0.40 | Good 0.94–1.00 but Aerials 0.48 (look-alike slash chords); wrong 0.22–0.40, Never Too Late 0.47. **This gate barely discriminates**: it rejects a wrong key (0.22–0.26) but not a wrong or badly fitting sheet on a right recording (Never Too Late 0.47 passes it while failing the others; Aerials, synced, is at 0.475). It is kept low on purpose and never decides alone; the bass share and fit − even do the separating. |
| spot checks, every change: bass right (share) | ≥ 0.50 | Good 0.89–0.99, Aerials 0.82; wrong 0.15–0.22; Never Too Late 0.30 |
| tempo vs reference bpm | ≈ 1 (±4%) passes; anything else fails (hard) | Aerials 107.7 against 159 is ≈ ⅔ before its repair, 161.5 after. Since PIPELINE 5 a grid at a simple ratio (½, 2, ⅔, 3⁄2, 4⁄3, ¾) is a hard failure, not a `beats` caveat: see *What a wrong beat grid does to the chords* |
| pitch read from the harmonic stems | soft; unmeasured (warn) if the stems are missing | the gates above were calibrated on them |
| sheet's capo / tuning agrees | soft, caveat `sheet`; only when the scan's shift is used | – |
| sheet unchanged | content sha256 (soft, drift) | – |

How the chords are measured:

- The sheet is parsed with the app's own parser (`src/lib/sheet.ts`), which cleans it: chord-definition lines ("C#  x4666x", "F(b5) = 1x1211") and chords named in a note before the song starts ("** play … instead **") are not played chords; a chord written in a case that can only be a typo given the rest of the sheet ("AM" once among many "Am": at most a tenth as often as a form used at least 5 times) takes the sheet's usual form; HTML entities are decoded. Nirvana loses a leading "C#" (a definition line), Aerials a leading "F(b5) F" (a note), Iss Tarah's "AM" becomes "Am"; Wicked Game, First Love and Never Too Late parse exactly as before.
- The **declared sounding shift** is capo + tuning offset (`server/pipeline/sheetShift.ts`). It comes from UG's fields, else from header phrases such as "Tuning: Eb", "half step down" or "capo 3".
- `scripts/sync.py` runs at the sounding shift and at 0 (the app's own request; reported under `atShiftZero`). Beats and loudness come from the mix; the pitch content (chroma, and the spot checks' bass) from the harmonic stems.
- `scripts/probe.py chordscan` runs the same aligner at all 12 shifts and spot-checks every change.

### Chord repairs

`npm run song -- repair <id>` (and `resolve`, after choosing) runs them, `server/pipeline/repair.ts`. Each changes the recipe only when the measured gates say so, and records what it tried in `recipe.chords.repairs` / `versionsTried`.

1. **Harmonic stems.** The chroma is read from mix − drums − vocals (`harmonic.flac`, made from the 6-stem split; the stems stage now runs before the chords). Measured on all songs, same sheets and shifts:

   | song | fit − even (mix → harmonic) | margin | spots ranked first, all changes | bass right, all changes |
   |---|---|---|---|---|
   | Wicked Game | 0.246 → 0.362 | 0.036 → 0.056 | 96/97 → 97/97 | 95 → 96 /97 |
   | First Love | 0.229 → 0.325 | 0.111 → 0.168 | 95 → 104 /111 | 105 → 107 /111 |
   | Aerials | 0.161 → 0.211 | 0.112 → 0.136 | 87/195 → 94/194 | 131/195 → 136/194 |
   | Nirvana | 0.147 → 0.234 | 0.087 → 0.141 | 52/57 → 55/56 | 51/57 → 50/56 |
   | Never Too Late (right copy) | 0.038 → 0.064 | 0.032 → 0.041 | 56 → 56 /122 | 37 → 37 /122 |
   | Iss Tarah's remix (wrong) | 0.044 → 0.092 | 0.011 → 0.002 | 37 → 29 /72 | 14 → 16 /72 |

   Better on every right recording, and the wrong one stays below every gate, so it was adopted. The app's chord sync uses it too once a song is split.
2. **Sounding shift.** When the 12-shift scan's best is another shift than the sheet's capo + tuning by a margin ≥ 0.05 (`scanOverrideMargin`), that is evidence against the **recording** first (another performance in another key; see *Choosing the recording*, the key check). The scan's shift is used (`shiftSource: 'scan'`, with a soft gate saying the sheet's note disagrees) only when something independent vouches for the recording's key (`recording.keyCheck.vouchedBy`): the requester supplied it, a second different upload is in the same key, or another version of the sheet declares that shift. Hallelujah: the album cut fits +5, the sheet declares capo 6, another UG version declares capo 5.
3. **Beat grid.** When the tempo is a simple ratio other than 1 of the reference (½, 2, ⅔, 3⁄2, 4⁄3, ¾), the beats are tracked again with the tempo searched only within 8% of the reference (`recipe.chords.beatBpm`; the tempo is still measured, not set). Kept only if the tempo then comes out ≈ 1 and no chord gate gets worse. The tempo is the grid's own: 60 / the median beat interval, not the tracker's estimate. Aerials: 107.7 → 161.5 (reference 159), bass right 0.70 → 0.82: kept. Never Too Late: 99.4 → 152 (reference 150), kept, but its chords still fail. Wonderwall (4⁄3, added in PIPELINE 5): 86.1 against 88 after the repair. Hallelujah's 99.4 against 95 is not a simple ratio and is not repaired.
4. **Another version.** If the chords still fail on a recording that didn't, up to 2 more Ultimate Guitar chords versions of the same song (UG's own version list, best by rating × votes, artist and title checked with `src/lib/sheetMatch.ts`) get steps 2–3; the first that comes out synced is kept. Never Too Late: both versions it has (v1 4.88★ × 478, v2 4.81★ × 31) stay unsynced, so the first is kept.

### What a wrong beat grid does to the chords

The chord gates read pitch, not time, so they can't see a wrong grid. Measured by forcing the aligner onto wrong grids on songs whose chords are right (same sheet, same shift; |Δ| is each chord change's time against the right grid):

| song (ref bpm) | grid | tempo | fit − even | chord change \|Δ\| median / p90 | ½ beat |
|---|---|---|---|---|---|
| Wicked Game (112) | right | 112.4 | 0.363 | 0 / 0 | 0.27 s |
| | ×4⁄3 | 152 | 0.121 | 0.14 / 0.40 s | |
| | ×3⁄2 | 161.5 | 0.130 | 0.16 / 0.28 s | |
| | ×⅔ | 76 | 0.323 | 0.28 / 1.05 s | |
| First Love (100) | right | 99.4 | 0.325 | 0 / 0 | 0.30 s |
| | ×4⁄3 / ×3⁄2 / ×⅔ | 136 / 143.6 / 66.3 | 0.327 / 0.329 / 0.303 | 0.14 / 0.42; 0.19 / 0.47; 0.30 / 0.67 s | |
| Nirvana (114) | right | 117.5 | 0.234 | 0 / 0 | 0.26 s |
| | ×4⁄3 / ×3⁄2 / ×⅔ | 161.5 / 184.6 / 78.3 | 0.225 / 0.221 / 0.231 | 0.19 / 0.56; 0.19 / 0.53; 0.28 / 0.77 s | |
| Aerials (159) | right | 161.5 | 0.221 | 0 / 0 | 0.19 s |
| | ×4⁄3 / ×3⁄2 / ×⅔ | 198.8 / 234.9 / 107.7 | 0.240 / 0.234 / 0.209 | 0.12 / 0.28; 0.12 / 0.37; 0.19 / 0.56 s | |

On every wrong grid every chord gate still passes (spot checks ranked first 0.46–1.00, bass right 0.70–1.00, as on the right grid), while the chord times move by about half a beat (median) to a beat or more (p90). A grid a little off (×1.125) lands back on the right beats (|Δ| 0). So **the tempo gate is the only guard on the grid, and it stays hard**; "chords synced" means right to about half a beat, on a grid at the song's tempo.

### tab

| gate | threshold | evidence |
|---|---|---|
| instrument part: beat grid locked; onsetWithin60ms | locked; ≥ 0.7 | Wicked Game 0.80, Nirvana 0.81, Aerials 0.74 (on the 4-stem "other"); Never Too Late 0.004 (see below). **This is the note attacks of one part, not a placement test**: aligned on their own, Wicked Game's acoustic and synth parts land 16 bars off and still score 0.72–0.87. |
| placement evidence (Songsterr; since PIPELINE 3; grid v2 since PIPELINE 5) | with a drum part: kick/snare tempo ≥ 1.5, pitch best feasible and > own null p99, kick/snare z ≥ 3 at ±1 beat; without one: the pitch check | see *Independent placement checks* below |
| voice part: sungPitchMatch | ≥ 0.6 | First Love 0.73 |
| tab inside the recording | first bar ≥ −2 s; last bar ends ≤ length + 2 s | Wicked Game's bass part sits at 34–320 s of 290 s and fails |
| span vs the tab's own tempo-map length | within 10% (soft, Songsterr only; caveat `cut` when the recording is another cut than the transcription's) | Wicked Game 0.025, Aerials 0.027, Never Too Late 0.006 |
| aligner failure | a `fail` with the real message, never a crash of the build | `AlignError: no tempo fits: …` when the tab is longer than the recording at every tempo |
| same revision as recipe | soft, drift | – |

How the tab is measured (`src/lib/track.ts` `notesSyncRequest`, shared with the tab page):

- **Tempo.** Songsterr's whole tempo map is used. The aligner's one bpm is the tempo the song spends the most time at (tempos within 3% counted together), not the first marker: Aerials' map starts with a 4-bar intro at 74 and runs at 159–168 after it, so the first marker made every tempo the aligner tried too long for the recording (milestone 1's crash). The changes go along (`tempoMap`) and the free warp honours them; the beat-grid lock counts notated beats (one notated beat is one beat of the record, whatever its tempo) and looks for the record's beat within 8% of the transcription's tempo, as the chord repair does.
- **Stems.** Every part aligns on the 4-stem split (htdemucs: vocals for a sung part, "other" for an instrument), which the build now makes (Apple GPU, CPU fallback, ~70 s; device in `separated.json`) and the app makes before aligning a tab. The 6-stem split was measured first and was worse: Wicked Game's guitar stem 0.80 → 0.75 (its "other" + piano + guitar: 0.75, mix − drums − vocals: 0.70), First Love's sung match 0.73 → 0.64 on the 6-stem vocals, Nirvana 0.81 (4-stem) vs 0.80 (6-stem guitar). Note that onsetWithin60ms depends on the stem it is measured on: the mix with its drums has more onsets, so Nirvana's 0.893 on the mix became 0.814 on the 4-stem "other" with identical bar times.
- **Tempo scale.** Only when a part fails at its notated tempo, 2/3, 3/2, 1/2 and 2 are tried; the one that passes every gate with the best match is kept (`tab.tempoScale`, `tab.repairs`). None of the six needed one; Never Too Late tried all four and none passes.
- **Parts.** Songsterr's default guitar part stays the default; every part is listed in `tab.parts` for a page to offer. A part that fails its gates is `unsynced`.
- **Independent placement checks** (`scripts/probe.py` "tabcheck", `server/pipeline/tabcheck.ts`), run for every Songsterr tab with a drum part and recorded in the report (`tab.measurements.placementChecks`):
  1. *Kick/snare, tempo (grid v2, PIPELINE 5):* the drum part's kick and snare notes, placed on the same bars, against the drums stem's low- and mid-band onsets; their share within 60 ms over the better of the same placement time-scaled ×0.98 / ×1.02 (`kickTempo`). Until PIPELINE 4 this used every drum note against every onset (`drumTempoRatio`, still in reports), which is blind on a dense kit: Everlong 1.03 at the placement and 0.95–1.03 at every wrong one.
  2. *Pitch, offset:* per notated beat, the tab's pitched notes (every pitched part, bass weighted) against the harmonic-stem chroma; the placement must be the best of every whole-beat shift that keeps the tab inside the recording, by more than the 99th percentile of the same margin for 300 bar-shuffled tabs (fixed seed). The feasibility window is what rules out section-length shifts, which repeated harmony makes invisible to pitch.
  3. *Kick/snare, beat:* kick notes (GM 35/36) on the drums stem's low band (20–150 Hz) and snare notes (38/40) on its mid band (150–4000 Hz), the placement against it shifted ±1, ±2, ±3 beats; paired McNemar z on the same notes. A one-beat error swaps downbeat and backbeat.
- **When a Songsterr tab is `synced`** (PIPELINE 3): its own gates pass (grid locked, onsetWithin60ms, inside, span) **and** the placement evidence passes. With a drum part that is all three checks (kick/snare tempo ≥ 1.5, pitch margin > 0 and > its own null p99, kick/snare z ≥ 3 against both −1 and +1 beat; `THRESHOLDS.tab.approx`); without a drum part it is the pitch check. Missing or failing evidence leaves the tab `unsynced`, and the report names the gate. Wicked Game, Nirvana and Aerials pass all three, so this changed none of their verdicts.
- **`synced-approx`** ("timing approximate"): with a drum part, all three checks pass and the only failing own gate is onsetWithin60ms. Without a drum part there is no such tier.
- **flat.io sung parts** (First Love) keep their own path: the sung-pitch match is itself placement-sensitive. Measured with the same notes moved by whole beats on the aligned bar times: true 0.734; ±1 beat 0.125 / 0.469; ±2 beats 0.169 / 0.129; ±1 bar 0.214 / 0.141; ±2 bars 0.171 / 0.183.
- **One bar grid per tab.** Only the pinned part is aligned; every other part is placed on its bar times (`placePartOnGrid(recipe, partIndex)` in `server/pipeline/grid.ts`: notes at their notated beats, linear within each bar, not snapped to attacks; `tabRequestFor` refuses another part). Aligned on their own, parts could land anywhere: Wicked Game's acoustic and synth parts at bar 1 = 34.1 s instead of 0.07 s, Never Too Late's bass 250 beats off.
- **Note attacks per part** (`tab.measurements.noteAttacks`): every part on the shared grid, the share of its notes within 60 ms of an onset of its own stem (bass on the bass stem, a voice on the vocals, drums on the drums, the rest on "other"). For a part picker; not a gate. Bass parts on the known songs: 0.67–0.74 on the grid; on Do I Wanna Know 0.46.

  Evidence (the three known-synced songs, plus Never Too Late):

  | song | drum ratio (wrong scales ×0.92–×1.08: max) | pitch margin | its null p95 / p99 / max (300 shuffles) | kick/snare z at −1 / +1 (±2, ±3) | transposition 0 best? (gap to next) |
  |---|---|---|---|---|---|
  | Wicked Game | 1.98 (1.07) | 0.075 | 0.013 / 0.018 / 0.022 | 10.1 / 11.2 (10.8–11.8) | yes (0.33) |
  | Nirvana | 1.98 (1.17) | 0.039 | 0.012 / 0.014 / 0.016 | 5.1 / 5.9 (5.8–6.5) | yes (0.25) |
  | Aerials | 1.82 (1.06) | 0.106 | 0.009 / 0.011 / 0.012 | 15.4 / 14.5 (11.0–12.9) | yes (0.27) |
  | Never Too Late | 1.84 (1.15) | 0.021 | 0.004 / 0.006 / 0.007 | 2.3 / 1.5 (1.5–1.9) | yes (0.049) |

  The drum check confirms tempo everywhere; the plain all-onsets drum share was blind to Wicked Game's beat offset (true .714 vs ±1 beat .715/.717), which kick/snare decides (z ≥ 10). Never Too Late passes the drum and pitch checks but not kick/snare: its kick share is flat (0.47–0.52 at every shift; 716 low-band onsets, the bass and guitars bleed into the drums stem's low band) and only its snare prefers the placement.

  **Grid v2 controls** (PIPELINE 5; 14 songs, the evaluation set's recordings as the grader's run had them, so some are covers). For each tab with a drum part: the placement, the same placement ×0.98 and ×1.02, and the tab placed on **another song's** recording (cross-song):

  | song | kick/snare tempo: placement | ×0.98 / ×1.02 | cross-song | kick/snare z (placement) | known right? |
  |---|---|---|---|---|---|
  | Wicked Game | 2.77 | 0.74 / 0.83 | 0.98 | 10.1 | no: measured on a recording that is not Isaak's (fingerprint) |
  | Nirvana | 2.22 | 0.59 / 0.52 | 0.97 | 5.1 | measured on a tribute band's cover (since removed: see *Nirvana*); no longer a known-right control |
  | Aerials | 2.83 | 0.47 / 0.54 | 0.97 | 14.5 | yes |
  | Everlong | 2.02 | 0.72 / 0.78 | 0.99 | 15.9 | consistent, not known right |
  | Basket Case | 2.03 | 0.76 / 0.76 | 0.98 | 11.0 | not known |
  | 99 Luftballons | 1.85 | 0.57 / 0.59 | 0.97 | 5.8 | not known (on a cover) |
  | Never Too Late | 1.74 | 0.70 / 0.67 | 0.92 | 1.5 | not known; z fails |
  | Do I Wanna Know | 3.28 | 0.42 / 0.52 | 1.04 | 1.2 | not known; z fails |
  | House of the Rising Sun | **1.36** | 1.03 / 0.93 | 0.87 | −0.8 | looks right, refused |
  | Wonderwall | 1.07 | 0.96 / 1.04 | 0.95 | −7.3 | no (a beat off: ±1 beat fits far better) |

  Where the placement measures 1.5 or more, every time-scaled copy of it is at most 0.83; where it doesn't (House of the Rising Sun, Wonderwall), the time-scaled copies come out about as high as the placement (0.93–1.04), because there the placement itself doesn't stand out. Every tab on another song's recording is 0.87–1.04, with kick/snare z −1.2 to +1.2. Right tempos with a kick pattern measure 1.74–3.28. **Only Aerials is known right** (on the band's own upload: kick/snare tempo 2.914, z 15.56). Wicked Game's row was measured on a recording the fingerprint says is not Chris Isaak's (see *Limitations*). Nirvana's row was measured on the tribute band's cover; on Nirvana's own MTV Unplugged upload the same tab measures kick/snare tempo 2.505 and pitch margin 0.0118 vs p99 0.0094 but z 2.03, so it is `unsynced` (see *Limitations*). Everlong is consistent on every check but is not known right. House of the Rising Sun (1.36) is the one right-looking tempo the rule refuses. The x1.02 and cross-song controls are part of the evaluation set and must never be confirmed.

  **`synced-approx`**: no catalog song has earned it. Out of sample: Archie, Marry Me (see *Limitations*) and Basket Case on noheronero's upload (third-party, chords synced in the recording's key).
- **Never Too Late** (distorted guitars): the grid locks at 152 vs 150, the tab spans 0.4–206.4 s of 206 s (0.6% from its own length), but onset detection finds only 118 attacks in 206 s of the "other" stem, so onsetWithin60ms is 0.004 and the tab is honestly `unsynced`. The placement looks right; the gate can't confirm it.

### stems

| gate | threshold | evidence |
|---|---|---|
| 6 Demucs stems + the 10-channel mixer file; same sample count; lag | present; equal; 0 | all six songs |
| residual of the six stems' sum | pass ≤ −15 dB; warn up to −8 dB; fail above | Five songs −20 to −26 dB; First Love −14.8 (warn) |

The mixer's "other" is the original minus the four named stems, so its full mix is exact whatever the residual. The residual measures how cleanly Demucs separated.

### Words

LRCLIB's line times are often those of another cut of the song. Once the split is there, `server/pipeline/lyricsAlign.ts` asks the voice part where the lines belong (times only, never words) and
keeps it as the recording stage's `lyricSync`; the tab page moves the words by it.

- **The rule.** The one shift, within 10 s, at which the voice rises most where the lines begin (`scripts/words_shift.py`), taken only when it rises by 6 dB or more, 3 dB more than at any other shift, at the
  same shift in both halves of the song, and no quarter of the song is better off unmoved. Lines past the recording's end are left out first, and a dozen must remain.
- **Otherwise nothing is kept**, and the page does what it does without: the shift its chord sheet suggests, or none. Words that jump part of the way through (another edit) end here.
- **A cover's tempo** is proposed by how much singing lies under the lines (`scripts/align_lyrics.py`) and believed only when the voice passes the same rule at that tempo. That overlap no longer
  moves anything by itself: it found nothing to move on Nirvana (1.35 s off), American Wedding (1.4) and Wonderwall (0.45), and was 0.7 s wrong on Wicked Game.
- **With which words.** How many lines there were and when the first begins is kept beside the shift. If LRCLIB answers with others later, the shift isn't used.

Of the 11 songs with a recording here, eight are placed, all within 0.1 s of where the voice begins (median). Ilahi and Hallelujah are refused because LRCLIB's version is another edit. Wicked Game is refused
too (its best two shifts are 1.6 dB apart): with its sheet the page is right, without it 2 s late. Measured with `lab/lyric-times`.

### Words by ear

The page of chords by ear has no sheet, so its words come from LRCLIB alone, and a shift for all of them alike can't hold where the recording is another cut or the tempo is free. There each line gets its own
place (`server/pipeline/lyricsPlace.ts`), kept in the song's `ear` as `words.at`: `[line, begins, ends]`, numbers only, beside the number of LRCLIB's version (`words.id`), which the page then asks
for (`/api/lyrics?version=`).

- **Heard.** Whisper's small model (MIT) hears the voice part three times with its windows moved (`scripts/words_hear.py`, `scripts/requirements-words.txt`). What it heard stays in `.cache/heard`.
- **Placed.** `scripts/words_place.py` finds the best way to lay the lines along the recording, in their order: what was heard says which line, the voice coming in says when, and lines keep the times they have to
  each other until another shift is worth a jump. Letters are compared as they sound, Devanagari and Latin alike. A line in a writing it can't read goes by its neighbours.
- **Word by word.** In a line that has its place, a word that two of the three passes heard at the same moment (0.4 s) begins there; the
  words between two such share the time by their length. A line goes on until its last word, also where the voice stops in between. The
  page puts each chord over the word or syllable sung then, or in a space after a word that is held.
- **Left out**: lines not sung, lines of a stretch where hardly any was heard, and lines nobody heard unless they stand between ones that were. **Said again**: lines heard clearly twice where none stands.
- **Which version.** All of LRCLIB's by the song's artist are tried; the one with most of the singing under its lines is taken, then the one as long as the recording. None, when less than 60% of the singing is under it.
- **Otherwise** the one shift above, without the lines past the recording's end, and else bars.

How well: on six songs one shift fits, with their recordings cut, or a stretch of them played twice, at random places: of 574 lines of the cut ones 10 were missed, 8 were more than a second off and 11 stood where
they aren't sung; of 742 with a stretch twice, 63 of the second rounds' lines were missed (they are then not shown). On the 11 songs the lines are within about 0.1 s (median) of other people's times for the same words.

### A song by ear alone

A song asked for by its names alone has no sheet and no tab to line up (docs/deploy.md, "Any song"). Its job is another one: `reference`, `recording`, `stems`, `chords`, `tab`, `words`
(`requestSong(…, { ear: true })`, `server/pipeline/ear.ts`). Ultimate Guitar and Songsterr aren't asked, also where they may be. Off unless `NEW_SONGS_BY_EAR` is `on`.

**The recording** has to be surely the song, because nothing else will tell. The search and its filters are the ordinary ones ("Choosing the recording"); on top of them, somebody else's upload is taken only at the
length the song's sources agree on (two of them at least, or its official upload), or at the length of an upload of the artist's own that the search found, also where that one can't be fetched; never at another edit's, and never when no
length is known. The artist's own may have any of its known lengths, unless another of theirs on the same site has one that more releases have (Wish You Were Here came as the 6:10 of a live album before). Nobody's is taken whose title says it is another take (an early version, a demo), nor somebody else's that names a DJ or GarageBand, comes from an account of remixes or covers, or is by a band named after the artist whose title says so ("Echoes Pink Floyd")
(Tum Hi Ho by its names alone got a DJ's remix, as long as one of two releases, before these last two rules). A cover of the very same length, by a name that hides it, would
pass. An upload has to name the song, also on the artist's own account (`anotherSong`); in another script that can't be told, and it passes at the song's main length only. LRCLIB's versions count as a source of its length when two agree, and as both sources when three do.
Without a recording the job ends, and says in a line why and what to add.

**A visitor's own link or file** has to look like the song too (`notAsGiven`): a link's name has to be the song's (one in another script can't be read, and passes) and may not say that it is a cover, a live take, a remix and the like, unless that is what was asked for, and its length has to be
within 8% of one the song is known at, where any is known. A file's name isn't kept, so only its length is checked; what was played to the microphone is taken as it is (`takenAsGiven`: it begins late or ends early), unless it is silent. Another song of about the same length
under this song's name isn't noticed then. But unless the song's words are found in a file or in a link that isn't the artist's own upload, its page says that nobody checked that it is this song, and it stands in nobody else's lists. The sound of a file or a take doesn't stay online (docs/deploy.md, "Any song").

**How likely the search finds one: not very.** Of 20 well-known songs asked for by name on 2027-01-01, from a home connection, 9 got a recording, all from SoundCloud: two from the artist, three from a label, four from
somebody else. One of the nine was an early version of the song, which the rule on titles now refuses, so **8 of 20**. YouTube lists them all and refused every download it was asked for, which is its right; nothing here goes round that.
From a data centre it can only be worse: YouTube is stricter there, whether SoundCloud answers a Cloudflare address is not known, and a search that is refused finds nothing at all. So a song's page mostly begins
with a link or a file the visitor brings, and the form asks for one when the search fails.

**The chords** (`scripts/ear`): the lab's listener at commit deb608a, which also made the catalogue's. It hears the recording and its parts without voice and drums with ChordMini's two networks and Beat This!,
on a processor alone, the same file always alike. `models.py` fetches the networks from their makers at fixed commits, checks every file's sha256 and writes them as ONNX. Left out is the third chord network, of ISMIR 2019,
because nothing says under what terms its weights may be used. Licences and notices: `scripts/ear/licences`. Why this version and not the lab's later ones:

| root / full name right, share of the time | the 11 corrected songs | 208 songs with known notes |
|---|---|---|
| **deb608a** | 92.9 / **79.4** | 85.0 / 23.7 |
| ac8324f | 93.8 / 74.5 | 86 / 57 (143 of them) |
| bfd0550, f4e9f9e | 93.7 / 74.4, 93.8 / 73.4 | – |

The corrected songs began as deb608a's answers, so the first column leans its way. The later ones write power chords where the guitars play no third, which the exam's many power-chord and riff songs reward; on
records they also leave out thirds that are there (Never Too Late by f4e9f9e: 8% of its full names right). Two of them use a network the lab trained itself. deb608a is the simplest to answer for, and what it lacks the tidy-up gives it back in
part. From ac8324f comes one file, `pulse.py`, which keeps one beat for the whole song (Hallelujah: 93 in six, now 63 in four).

**The tidy-up** (`scripts/ear/mend.py`), fixed rules, no song's name in them. They were read off how the 11 songs were corrected on 2027-01-01:

- the rounds of a part have the same chord in the same place, unless one is plainly heard otherwise; and the same name for it ("F#" and "F#7" are one of the two);
- where most of the song's chords, on three roots or more, have hardly a third in them, they are power chords; a single third that is hardly heard is the key's;
- **a third in doubt**, chord by chord: where a chord goes against the key, was heard hardly better than the other one on its root, and has a soft third, it is the one the song has on that root elsewhere, if that one is plain;
  otherwise the third is left out ("G5"). How sure it is there is how sure its root is. An amplifier's overtones, and a string's own, make a soft major third where nobody plays one;
- a chord of a beat and a half at most that was hardly heard (under 0.6 sure), between two that are the same, is none (`flickers`, read off Zeher: Em7 and Am changed places every half second there). A short one that was heard well stays: One More Time's G is there;
- **a root without its chord** (`root_only`): a chord too unsure to be shown (under 0.5) whose root was heard well (0.7 and more) is told as that root and its fifth. Read off One More Time: over one A in the bass the networks say A, A7 and Asus4 by turns, each
  got a third of the say, and nine bars were empty, on the page and in the tab. Of such stretches in the songs with known chords the root is right 79 to 94% of the time, the chord as it was called only 25%;
- **breaks** (`faded`): three beats or more in a row in which a chord's own root was hardly heard are cut out of it and are as unsure as they are, mostly a dash. Read off Housewife, where the band stops and the chord before went on. Of beats like that the root is right at most half the time;
- **thirds that fit no key** (`parallel`): four roots or more whose thirds are soft and go together in no scale, while the roots and fifths do, are power chords (Smells Like Teen Spirit: F5, Bb5, Ab5, Db5, not F, Bb, Ab, Db). A minor key's own major fifth chord doesn't count against it;
- the key of a song of power chords is the scale of its roots and fifths (`bare_key`; right for 5 of 7 such songs whose scale is known, 2 before);
- a stretch of eight beats or more counted twice as fast as the rest is counted like the rest (`pulse.py`, `one_step`; Hotel California: 27 s of it). On the eleven corrected songs the bar lines are right for 89% now, 80% before: Ilahi has them, 98% right;
- the capo is the fret that leaves most of the song's time in open shapes, if that is at least a fifth more than without one and at most half of the barre chords are left (power chords are as easy on any fret);
- **no bars** where hardly anything drums and the count is over 110 (it is as likely the half beats: the slower count is given), or where over a tenth of the bars are of another length. The chords then stand over the words, without beat dots;
- where a guitar is heard in less than a quarter of the song, the page says that there is almost none.

The parts of a song ("part 1") aren't named on these pages: on two of five songs looked at closely the same part had two names, or two parts one.

**The four rules of 2027-01-02, measured.** On 476 songs and takes with known chords (guitarists' takes, made-up songs, and 11 records lined up with a person's sheet; most were heard again from kept answers of the networks). A quarter, drawn by name, was looked at once, when the rules were settled.
"Wrong" is the share of the time in which a chord is shown that would sound wrong; "gap", in which none is shown though one sounds.

| | root | with its kind | wrong | gap |
|---|---|---|---|---|
| 347 to work with, before | 83.8 | 60.4 | 16.2 | 4.4 |
| now | 83.8 | 62.3 | 15.7 | 3.0 |
| **129 held out, before** | 85.9 | 70.0 | 15.2 | 4.6 |
| **now** | 85.9 | 69.6 | 14.7 | 2.3 |
| the 11 corrected songs, before | 93.6 | 89.2 | 4.8 | 4.0 |
| now | 93.6 | 88.5 | 4.9 | 3.1 |

So the gain is fewer gaps and a few less wrong chords, not better ears. The rule on thirds that fit no key spoke up in 12 of the songs to work with. The kind came out better in all 12, but three of them are half power chords or less, and in one of those the wrong chords rose by 3.5 points (24.8 to 28.3%). Of the held-out ones it spoke up in 7: five came out better, one the same, and one
made-up song of real major and minor chords became power chords wrongly (its kinds went from 92% right to none). That one song is more than the whole fall of "with its kind" there; the rest is chords that were hidden and are now shown without their third.
In guitarists' single takes more is shown without its third than before.
Showing more also shows some wrong chords: they rose by over half a point in 20 of 358 songs (the corrected ones among them) and in 6 of the 129 held out, and fell in 39 and 15. Where a break is now a dash, the tab can have an empty bar it did not have: Zeher has one, at 112 s.

**What they don't mend**, because the networks themselves hear it so: Billie Jean's first 38 s and two other stretches, a bass line that goes from F# to C# and back with no chord over it (27 bars stay empty, and the page says that the song is hard to hear; calling those F#5 would be right half of the time, measured on
the other songs); Wish You Were Here's first bars (Em7 is heard for one beat, then the open strings of G); the first ten seconds of Tum Se Tum Tak; American Wedding's first 52 s, where all four answers of the networks say that no chord sounds; Iss Tarah from 2:26, where the bass moves every beat and the networks fall out.
Tried for these and left out, since nothing came of it (0.3 of a point at most, either way): how much a place listens to its other rounds (half to one and a half times as much), not listening to rounds where nothing sounds, or to those that go otherwise right there; taking the song's own third for a root-only chord.

**What the page says.** Where more than half of what is told is power chords, it says "told as power chords", last in the line, after the tuning, the key and the tempo; a phone's chords page begins "by ear, as power chords".
That is how the chords are told, not what the song is: it would stand on 79 of the 487 songs with known chords, and in 10 of those half or less is really power chords (in five, none). Behind the words it says that some may be major or minor all the same.

**Not sure enough.** Chord by chord the listener's sureness says little (it was 0.85 sure of a wrong third). Over a whole song it does. Of the 268 songs and takes with known chords below:

| its sureness, on average | songs | root right | time in chords that would sound wrong |
|---|---|---|---|
| 0.8 and more | 189 | 89% | 12% |
| 0.75 to 0.8 | 33 | 78% | 24% |
| 0.6 to 0.75 | 44 | 75% | 26% |
| under 0.6 | 2 | 57% | 43% |

(With the rules of 2027-01-02, over 476 songs: 0.8 and more 362 songs, root right 90%, wrong 11%; 0.75 to 0.8 54, 73%, 27%; 0.6 to 0.75 54, 64%, 30%; under 0.6 6, 39%, 35%. The same limits hold.)

So under 0.8 the song's pages say that many chords may be wrong, and only under 0.6 is it refused. (For a day everything under 0.75 was; that took Billie Jean, 0.69, its words and its tab away, and it is no worse than what was let through just above.)

**Against the chord sheets** of songs that no rule was made from (their sheets lined up by this pipeline, and never shown to the listener; a sheet can be wrong too):

| root right / with the right third, % of the time | before these rules | now |
|---|---|---|
| Stand by Me, Everlong, Hurt, Nobody, 99 Luftballons | 80 to 97 / 80 to 97 | the same |
| Do I Wanna Know? | 87 / 60 | 87 / 79, a fifth of it without its third, and said to be unsure |
| Someone Like You, Basket Case (the third's rule comes from these two) | 92 / 84, 77 / 69 | 92 / 92, 77 / 77 |
| Creep, Wonderwall, Fast Car | 97 / 88, 94 / 94, 73 / 72 | the same |

Archie, Marry Me agrees with its sheet for 43% of the time only, and the sheet is the one that is off: where it says A and Em, C natural sounds and the bass plays C.

**Kinds of songs.** Served well: strummed and picked pop, folk and Hindi film songs with a steady beat. Served in a plainer way: a piano song (no bars, and a word that there is no guitar); pop punk and other power-chord songs (thirds left out where nobody can tell; short
passing chords are missed, and the tempo is no beginner's). Shown as unsure: riffs of single notes and sparse grooves (Do I Wanna Know?, Billie Jean). Not tried: metal, rap and dance tracks, jazz, live takes, medleys, and words in languages other than English and Hindi (those mostly end in bars).

Tried and left out, since they changed nothing or did harm: taking away chords of one beat, moving every change onto the beat, bar lines that are harder to move. (Changes are on beats already, and no chord is under 0.8 of one.)

| root / root and kind / full name right, % of the time | raw | tidied |
|---|---|---|
| the 11 corrected songs (the rules come from these) | 93.5 / 84.6 / 79.9 | 93.5 / 89.2 / 85.3 |
| of those, the capo as corrected | 6 | 9 |
| **not used for the rules:** 121 takes by guitarists, ordinary chords | 75.7 / 68.3 / 43.7 | 75.7 / 68.5 / 43.9 |
| 19 takes by guitarists, power chords and riffs | 80.4 / 8.2 / 4.0 | 80.3 / 37.3 / 32.9 |
| 48 made-up rock songs | 94.4 / 48.0 / 44.6 | 94.7 / 73.3 / 69.7 |
| seen while the limits were set: 180 takes of GuitarSet | 82.4 / 77.1 / 61.8 | 82.4 / 77.6 / 62.7 |
| 28 made-up songs | 96.4 / 83.3 / 70.7 | 96.4 / 79.5 / 67.7 |

(This table is from before the four rules above. The rows of guitarists and made-up songs were measured before the rule on a third in doubt, which moves them by 2 points at most, and the time in chords that would sound wrong by 0.2. On the 11 it costs 1.4: First Love / Late Spring's E is now an E5, for nobody
can tell it from the wrong F# of Someone Like You. The rule on bars takes them from Hallelujah, where a third of the bar lines were wrong. The last two rules, of 2027-01-02, leave these numbers where they are, but for 0.1 of a full name on the 11.)

So the gain on the 11 is mostly one song's power chords (Aerials, 12 to 74), one wrong third (Never Too Late) and sevenths; on a new song with ordinary chords expect next to none. It can also do harm: three of the 28 made-up songs
became power chords wrongly. **About one chord in six to four has the wrong root on recordings nobody corrected, and under half have the full name of what the guitarist meant** (an added note more or less counts as wrong there).
No listener has passed the lab's exam (docs/sources.md).

**The tab** is made from the chords and from the guitar's own part (`server/pipeline/tab.ts`, `scripts/ear/tab.py`, `src/lib/earScore.ts`). It is kept inside the chords' `Ear` as `tab`, numbers
only: the rhythm of each kind of part, and stretches of notes that were surely heard. The page draws it as any other tab, at `#/tab/<song>`.

- **Arranged** bars hold the shape of each chord, behind the capo, in one rhythm for the whole song. The page says "arranged from the chords by a program, not what the guitarist plays", and whether the rhythm is the record's or an even strum.
  The guitar's starts are heard by basic-pitch (Spotify, Apache-2.0). **A rhythm is written down only where it is plain to hear:** the same places struck in at least 65% of the bars, and the others in so many fewer (half of all bars). Of the eleven songs below only Zeher's is; of the catalogue's eleven Wildflower's, Wicked Game's and The Man Who Sold the World's.
  It is counted from where each bar begins, on bars that have all their beats: a song's first bar is often short. (Until 2027-01-02 the bars were counted off from the first beat, and those last two songs stood on the wrong beats: of Wicked Game's strikes 43 in 100 met one of the guitar's, now 85; of the other's 79, now 92.)
  The page says that the strum falls where the guitar is struck in most bars, and that what it plays between is left out: Wildflower's three strums a bar cover a third of what the guitar does.
  Elsewhere the chord is struck on every eighth, or on every beat where less than half of the places between the beats are struck, or where eighths would be more than 7.5 a second. On 12 takes of chords from GuitarSet, split out of a band, the places struck have an F1 of 0.78; striking every eighth gives 0.77, every beat 0.54.
  (Until then each part of a song had its own rhythm, 0.76 there. Measured against the records by an inspector, it was no nearer than plain eighths on ten songs of eleven, and harder to play: triplets in One More Time, whose beats are told 30 ms late, and twelve sixteenths a bar in Smells Like Teen Spirit. So small a lateness is taken out now.)
  Where a song's guitar is 20 dB or more under its band there is none to hear, and the rhythm is the band's. Where nobody can tell where a bar begins, one beat's rhythm stands on every beat, and four beats stand for a bar. Where the listener fails, every beat is struck. So a song with chords has a tab; only one without a beat has none.
  A chord that comes between two beats is struck there, whatever the rhythm says, and one that comes just after a place of the rhythm (within two fifths of the way to the next) is struck on it: a free hand seldom changes right on the beat.
  In a fast song such a change stands alone: strikes of the rhythm less than 0.25 s before or after it are left out (Aerials had 102 of them, half with a change of shape between). Beats counted in a rush before the music begins are no bar of it.
- **Beside a song's other tabs:** the header says chords · tab · full tab ↗ where the full tab is on Songsterr, which doesn't let itself be read, and an old address of that tab leads to this one. Where a tab from flat.io opens here (First Love / Late Spring) that is the song's tab, and this one stands after it.
- **Heard** bars hold what was heard, string and fret, and the arranged ones beside them are fainter. **The program as it ships shows none.** basic-pitch hears notes, not strings, and can't tell which of its passages are good:
  of 4-second passages of EGDB where it was at least 0.9 sure, half were good, and in 12 real songs at most 3 passages in 1,000 came that far. A listener that hears strings goes in one place, `hear()` in `scripts/ear/tab.py`,
  with a file that says how far to trust it (`lab/any-tab/trust.py`). The lab's own, which isn't part of this repository, was tried so: from 0.9 on it showed 4 bars of one song and none of the other 11 (100 seconds of each).
  At 0.5 it would show a quarter of the passages, and be wrong in many.

Picking is told from strumming only by a listener that hears strings; until then a picked song is shown strummed. Nobody has played along with these tabs.

**How near they are to the record**, eleven songs made by the real runner (docs/sources.md, "Counted a third time"), measured on their separated parts on 2027-01-02: what the frets sound goes with what the record sounds, bar by bar, by 0.61 to 0.87 (1 is the same notes, a semitone off gives about −0.3).
Served well: Someone Like You, Wish You Were Here, Hotel California, Tum Se Tum Tak, Zeher, Lag Jaa Gale, Boulevard of Broken Dreams. Plainer than the song: Housewife, One More Time. Hardly a beginner's: Smells Like Teen Spirit (a change every second, and whether its chords are major can't be heard under the distortion) and
Billie Jean (the F#m stands for a riff). Known to be wrong and left so, since no rule was found that doesn't harm others: G for Em7 in the first bars of Wish You Were Here, the first 10 s of Tum Se Tum Tak, an Ab at 1:30 and 2:50 of Lag Jaa Gale, a few bars of Housewife.

`npm run song -- tab <ear.json>…` makes one for a song whose chords by ear are there already, from the recording and parts in the cache: `<song>.json` and `<song>.txt`, files and nothing else. All eleven of the catalogue got one on
2027-01-02, from the chords that were online that day; `npm run runner -- ear-tabs` puts them online ([deploy.md](deploy.md), "Tabs from chords by ear"). The same file gives the same tab, with one thread or four. It takes 3 to 6 seconds, 5 to 11 CPU seconds and 0.3 to 0.5 GB a song.

**The words** are placed as in "Words by ear", above. The end of a line isn't taken for another line that has the same words ("think you can tell"). When LRCLIB has none, or none goes with the recording, the chords stand in bars.

Three songs went the whole way on 2027-01-01, from a visitor's request to the page's answer, with the Worker's own code as the queue on one machine: Alvvays' "Archie, Marry Me" from a file, Phoebe Bridgers'
"Motion Sickness" and The Local Train's "Choo Lo" by their names alone. Every line of their words was placed. Nobody has played along with their chords.

`scripts/ear/test_ear.py` has the rules on songs made of numbers; `server/pipeline/ear.test.ts` the choice of a recording.

### In the browser

The same hearing without a server: a visitor's own sound file, heard by the visitor's own browser (`src/lib/hear`). The file goes nowhere. The page is `#/hear`, behind a switch that is off ([deploy.md](deploy.md), "Songs from your own files").

**What it is.** `hear.ts` has the browser read the file (`soundIn`, mono at 22050, and half of what its two sides differ in) and starts `worker.ts`, where the rest happens away from the page: `front.ts` makes the spectra, the tuning, the notes and the bass that librosa makes
for the Python (written anew, no code of librosa's); `nets.ts` asks ChordMini's two networks, Beat This! and basic-pitch through onnxruntime-web (MIT), on the graphics card where there is WebGPU and JSPI (Chrome), else on the processor;
`pulse.ts`, `decide.ts`, `mend.ts`, `tidy.ts` and `listen.ts` are the rules of `scripts/ear`, step by step, and `tab.ts` is the rhythm of `tab.py`. Out comes what `listen.py` writes, which `earFrom` reads, and an `EarTab`.
What only a listener with separated parts or with strings has a use for isn't there: `--raw`, `presence`, tab.py's stretches shown as heard, and librosa's beat tracker, which the Python falls back on where the network hears fewer than eight beats (here the chords then stand on even half seconds).

**No separated parts.** A browser hears the recording alone, and that costs: the bass and the guitars aren't heard by themselves. By today's rules, on the songs with known chords whose answers were kept both ways
(the networks' answers are the Python's; the browser's are the same, below):

| | root, with parts | alone | with its kind, with parts | alone | wrong, with parts | alone |
|---|---|---|---|---|---|---|
| the 11 corrected songs | 93.6 | 91.5 | 88.5 | 87.0 | 4.9 | 6.4 |
| 11 records with a person's sheet | 86.1 | 85.4 | 77.9 | 77.2 | 15.2 | 17.5 |
| all 307 | 85.9 | 85.8 | 58.2 | 56.3 | 14.2 | 14.6 |

(The corrected songs began as answers heard with parts, so they lean that way. In the 307 are 164 made-up songs of riffs and power chords. `listen.py` without parts goes by the same rules.)

**Power chords from the recording alone** (`soft_all` in `mend.py`, `softAll` in `mend.ts`). With parts a root is bare when its own third is; beside a voice and keys none ever is, and the song is judged as one: where its thirds, all in all, are softer than 0.36 of root and fifth,
and the networks don't tell its major from its minor chords plainly (5.5 in the mean, a log), the roots whose third is under half as loud are told as power chords, the key by roots and fifths. The numbers were read off 242 of the 307 songs and looked at on the other 65. On the songs that are mostly power chords (146)
the kind is right 37.6% of the time, 15.1 before (44.0 on the held-out ones); on the 161 others 73.2, 73.5 before. It speaks up in 53 of the 146 and in 4 of the others, two of which have no power chord at all. Of the 21 real records here that aren't of power chords, none; of Aerials, yes
(81.0 to 87.0 for the eleven is that one song). Both Aerials and Nothing Else Matters, which the second number keeps its thirds, were known when the numbers were chosen. Two in three songs of power chords are still told as major and minor, so the page says behind "by ear" that a power chord may stand as either.

**When it says that many chords may be wrong.** Under 0.84 here (`ALONE`), not 0.8: of the 59 songs wrong for over a quarter of their time it is said of 47 (37 at 0.8), and of 66 that are less wrong (36). Twelve of the 59 aren't told.

**Beside the Python**, on 12 recordings (138 to 391 s; the Python without parts too), on an M1 Pro. From the same numbers the rules tell the same song to the last digit: all 12, and 1,000 of 1,000 made-up ones (40 of those are in the tests).
From the same samples all chords, beats and bars are the same as well. From the file, what differs is how Chrome and ffmpeg bring it to 22050:

| from the file, mean (worst) | |
|---|---|
| time with the same chord | 99.6% (95.2) |
| with the same root | 99.9% (99.2) |
| beats within 70 ms, F1 | 99.9 (98.8) |
| key, capo | 12 of 12 |
| rhythm of the tab | 11 of 12 (Blackbird, picked: even the same samples give quarters for eighths) |

The worst is Bulla Ki Jaana: G#m in some bars where the Python says G#m7, and twice as many beats in its first seconds.

| Chrome, for 4 minutes of music | seconds | most memory of the page |
|---|---|---|
| WebGPU | 8.5 (7.9 to 9.3) | 0.6 to 1.1 GB |
| WASM, one thread, as the site is served today | 35 (34 to 36) | 1.1 to 1.5 GB |
| WASM, four threads (needs COOP and COEP headers on the page, which an embedded player may not stand) | 13 (12 to 14) | 0.9 to 1.6 GB |

The Python takes 12 s with two threads. Half of the WASM time is the beats' network. The memory is the process's, with about 0.1 GB of it there before; up to 0.4 GB is what reading the file leaves behind for a while. Smaller batches and onnxruntime's memory settings changed nothing.
Safari's engine (WebKit of macOS 15, in a view without a window, by `--serve`) hears the same: chords 99.6% (95.2) of the time, beats 99.9 (98.9), key 12 of 12. It has neither WebGPU nor JSPI there, so it was WASM on one thread: 35 to 43 s for four minutes
on the five songs under four minutes, and up to three times that on the longer ones, which after half a minute went slower all at once; most likely because the view was hidden, and a page that is put away would fare alike. Firefox wasn't tried.

**On a phone: not measured.** What can be said: a late iPhone's cores are about as fast as this Mac's, so a minute or so for four minutes of music by WASM (no browser on an iPhone is known here to have JSPI, so none gets the graphics card); a middling Android phone is three to five times slower a core,
two to three minutes by WASM, less where Chrome has WebGPU. The memory is the real risk: a phone's browser may close a page that holds 1 GB or more, and then there is no message. A page put away is slowed or stopped. A page that uses this should say how long it takes, show how far it is, and hold long files back on phones until it was tried on some.

**What is fetched**, once, then kept by the browser (Cache API): the networks, and onnxruntime's program, which is a file of the site (14.2 MiB for WASM, 17.1 for WebGPU; 2.4 and 2.8 MB as sent with brotli; its third build, for WebGPU without JSPI, is 27.4 MiB, over the 25 a static file may have on Cloudflare, and isn't used).

| the networks (`scripts/ear/browser/smaller.py`) | MB | time with the same chord as from the full ones, from the same samples |
|---|---|---|
| `full`, as models.py makes them | 32.9 | |
| **`half`**, weights in two bytes, made whole on opening | 17.7 | 100% in all 12 |
| `byte`, weights in one byte, likewise | 10.4 | 99.5% (95.2); beats F1 99.9 |
| fp16, which reckons in halves | 18.4 | 99.5% (95.8) on a processor; on WebGPU 77.5% for the one song tried (root 99.0), and no faster |
| int8, which multiplies in eight bits | 18.4 | 99.95% (99.6) on a processor, no faster by WASM; on WebGPU over twice as slow |

`half` is what `hearSong` takes; `byte` is there for slow lines. `src/lib/hear/models.ts` names each file with its sha256, and the page takes no other.

**Putting the networks somewhere.** They aren't in this repo. Make them (`models.py`, then `smaller.py … half`), put the lines it prints into `models.ts` where they differ (`beats_small0` comes out of PyTorch with other bytes now and then, and answers alike), and put the four files in one folder that is reached by address: R2, or a folder of the site's static files (each is under 25 MiB).
Another origin has to allow the page's (`access-control-allow-origin`). The folder is `models` in `hearSong(y, { models })`; the page that uses it takes it from its configuration. The notices of the networks, with what was changed in them, and of onnxruntime are at `/hear-licences.txt` (public/), those of the code inside onnxruntime at `/onnxruntime-notices.txt` (Microsoft's own file, from version 1.32.0, and musl's); `#/hear` always links to the first, which names the second.

**The page.** `line.ts` takes the files: a look at each (kind, size, length; a file that can't be heard is refused in a line, with the reason), its names (`tags.ts`: ID3 1 and 2, iTunes' in m4a, flac, ogg and opus, wav and aiff; else the file's name; else what was typed in the search), which can be put right;
then `shelf.ts` puts file and names in the browser's database (IndexedDB `fretboard-heard`) *before* anything is heard, so that a page that closes midway leaves something to go on from. It doesn't begin again by itself: if it was memory that closed the page, it would again.
One song is heard at a time, in all windows of the browser together (Web Locks), and the same file given in two is heard once. Each window holds a lock on the songs it has in hand: "stop" and "remove it" take a song off the shelf only when no other window holds it and nobody has finished it since.
What is left undone is told on home and the add page too. A file that can't be heard at all (silence, noise, too short, no sound in it) is told once and not kept; "try again" is there only where it may help. The screen is kept on meanwhile (Wake Lock), where the browser lets a page do that. A song's name is `mine-` and sixteen letters of the file's sha256, so the same file is the same song;
its pages are the ordinary `#/chords/…` and `#/tab/…` (`HeardSong.tsx` → `EarPage`), playing the file. localStorage has a short list of them (`src/lib/heard.ts`) for home, the search, ⌘K and the add page, where they are renamed and removed.
How sure the listener has to be is as above: under 0.6 there is no page, under 0.84 the page says that many chords may be wrong (`sure.ts`; the pipeline, with parts, goes by 0.8).
Longest: 15 minutes, on a phone 8, which nobody has tried. 14 min 50 s took 31 s and 1.1 GB with WebGPU, 125 s and 1.3 GB with WASM (one browser process at its most, M1 Pro).

**The words.** They are asked of LRCLIB by artist, title and length, as everywhere; nothing is asked without an artist, and the answer has to name the same song. Of 18 songs 17 had words within two seconds of the recording's length, and yet in 7 of the 17 they would have stood over a second off: length alone isn't enough.
The pipeline goes by the voice part, and a browser has none. `voice.ts` takes the middle of the stereo picture between 200 and 5000 Hz instead (what both sides share, less what they differ in), and asks that it gets louder where the lines begin: by 3 dB at the best shift, 0.8 dB more than at any other shift, and in both halves of the song at the same one, within half a second.
At these limits 9 of the 18 songs have their words in time, each within half a second of what the voice part says; of 306 pairings of a song with another's words none was taken, and of 54 with the second half moved none (with the last third moved: 2). From one channel alone it is 4 of 18.
The limits were set on these same 18 songs, so on others it may do worse. Where it isn't sure the words stand after the chords, not timed, as an old hit's do. Other names, and it is asked again; nobody answered, and it is asked when the song is next opened.

**Doing it again**, with recordings of your own (nothing of them is committed, nothing leaves the machine):

```
python scripts/ear/browser/reference.py WORK/ref --models MODELS song.m4a…      # with both requirements files, as for listen.py
python scripts/ear/browser/made.py > src/lib/hear/made.json                     # after any change to the rules; then npx vitest run src/lib/hear
npx vite-node -c scripts/song.config.ts scripts/ear/browser/compare.ts -- WORK --songs FOLDER --models FOLDER [--size half] [--wasm] [--threads 4] [--same]
python scripts/ear/browser/reference.py WORK/ref --tabs                         # once, after the first compare: the rhythms; then compare again
```

A rule changed in `scripts/ear` has to be changed in `src/lib/hear` too: the test says so as soon as `made.json` is written again.

### Old hits

The 739 songs of McGill's Billboard set ([sources.md](sources.md), "Old hits") don't go through this pipeline: there is no recording, so nothing is lined up and no gate is asked. Two commands make them, from files somebody
downloads from McGill by hand (`annotations_salami_chords` and the index):

```
npx vite-node -c scripts/song.config.ts scripts/old-hits-words.ts <McGill-Billboard> <index.csv> <a folder outside the repo>   # LRCLIB, one question at a time → data/old-hits-words.json
npx vite-node -c scripts/song.config.ts scripts/old-hits.ts <McGill-Billboard> <index.csv>                                     # → public/old-hits/
```

- **Which songs.** 890 entries are 739 songs: the same song at two places in the charts is one. Names are the index's, with the apostrophes it lost put back.
- **Times.** They wrote down when each line of bars begins. Its seconds are shared among its bars by their length, which gives the tempo of the lines around it within about 3% for 96 of 100 lines. Told apart by that tempo: a chord held
  longer than its bar (132 lines), a pause (105), a last line cut by the fade (208) or ringing on (133). 132 lines go a fourth slower or faster than those around them and stay as written. Inside a line the times are worked out, not heard.
- **Bars.** Every metre they wrote, and single bars of another one. 12/8, 9/8 and 6/8 are counted in threes (4, 3 and 2 beats). A bar of 3/8 in a song of quarter notes is a beat and a half long and shows two beats.
- **Parts** have the names they gave them; a line of theirs is a line on the page.
- **Chords** have the names guitarists write. 3.5% of the time the page's name says less or more than theirs: mostly a bare bass note (shown as a power chord), elevenths, thirteenths and added notes no common shape has. "No chord" is a dash.
- **Capo** by the rule of songs by ear. Nobody wrote down a tuning, so none is given; whether a record is off pitch isn't known either.
- **Words.** A version of LRCLIB's counts when it is within 3 s as long as the recording, 90 of 100 of its lines begin where a voice is marked, lines fill 80 of 100 of the singing, the voice's entries have a line within 1.5 s (the middle one;
  of two, the worse) and the first is within 2.5 s. Then every line of bars that is sung is looked at (`against`, server/oldHits/words.ts): at least 40 of 100 must have a line of words within 0.6 s, all of them moved by one distance of no more than
  1.4 s (a voice comes in before its bar, or after), and in no quarter of the song may another distance suit 40 of 100 more of them: there the words have gone off. Of the versions that pass, the steadiest is taken; where two about as steady are more than
  a second apart, none is, since nothing here tells which is right. That places 315 songs (389 before the second look, 42 of which had words at clearly other times than now). Tried on words that are surely right (139 songs): left as they are 96 of 100
  are accepted; moved by 3 s 1 to 4, by 2 s 12 to 15; with only the second half moved by 2 s 14, by 4 s 27 to 45; with the last third moved by 2 s about 33, by 4 s 49 to 59 (a whole line off looks like the next line); another song's words 1.6.
  Words are never moved to fit: the marks found the right way to move them hardly oftener than a wrong one. Nobody has listened to any of it: words may be a second or two off the chords.
- **Letters.** A chord is spelt by the key, one borrowed from the minor in flats (Bb in D, Eb in C), a bass by what it is of its chord (D/F#, Cm/Eb); the shapes behind a capo likewise, by their own key. "C7add13" stays so: what the app draws for "C13" has the
  11th in it and is no shape to play.
- **Strum.** The chords page offers its common patterns in 4/4 and 3/4 only; in 12/8, 6/8, 2/4, 5/4 and 7/4 it is one stroke a beat (`patternsFor`, src/lib/song.ts).

**The two other collections** ([sources.md](sources.md), "Old hits: two more collections") are read into the same annotation and go the same way from there (`buildHit`). `scripts/old-hits.ts` takes all three and writes one index:

```
npx vite-node -c scripts/song.config.ts scripts/rock-words.ts <rock_corpus_v2-1> <rs200.txt> <a folder outside the repo>   # LRCLIB → data/rock-words.json
npx vite-node -c scripts/song.config.ts scripts/old-hits.ts <McGill-Billboard> <index.csv> <rock_corpus_v2-1> <rs200.txt> <the anthology's .xml files>
```

- **What is wrong in the corpus** is put right in `data/rock-corrections.json`: keys moved by half steps (`by`), the other author's version (`take`), a song left out (`out`), each with the reason and the proof. [rock-keys.md](rock-keys.md) has every song's key and who says so.
- **Rock Corpus** (`server/oldHits/rock.ts`). Its rules ("Vr: $VP $VP") are put in the place of their names, its numerals read by its own page's rules. Every bar has its time, so nothing is guessed from the tempo; a line has four bars, and is cut where sharing its time evenly would put a bar more than 0.15 s off.
  A beat has one chord, the longer of two: chords pushed off the beat (Kashmir, Paranoid Android) are moved to it.
- **Their words** (`placeByNotes`, server/oldHits/words.ts). The corpus says when each note is sung, so a version of LRCLIB's is held against those: 85 of 100 of its lines must begin within 0.4 s of a note after a rest, 70 in each third of the song, 25 more than other distances give on the average, and in no third may another distance
  suit 10 of 100 more. All lines may be moved by one distance of up to 2.5 s where 93 of 100 then fit and no distance further off does nearly as well. 65 of the 183 songs have words. Tried on the 72 songs of the corpus that pass: another song's words are taken 1 time in 5,112;
  words moved by 1 s or more are taken again in 17 to 53 of 100, 95 of 100 of those moved back to within 0.5 s; with the second half moved by 2 s 6 of 100, by 4 s 4; with the last third moved by 2 s 15, by 4 s 10. The limits were set on the first 78 songs, these counts are of all.
- **Anthology** (`server/oldHits/anthology.ts`). MusicXML: bars, repeats and endings played out, the chords over the staff. "D.C." and "D.S.", "al Fine" and "al Coda" are followed; a pickup bar is played once. The tempo is 96, in eighths by threes 66.
- **Its words** (`server/oldHits/sheetWords.ts`). Every syllable has its note, so each chord stands over the syllable it comes with. The second verse is sung the second time round, and so on. Lines are cut at the sheet's own commas, full stops (not that of "St."), capitals and rests, by the cheapest way to cut the whole song. What the files spell wrongly is put right in `data/sheet-words.json`, by song; the same table
  says whose words are left out and why. The making fails if the table names a song that isn't there or a slip that isn't found.

- **Its tune** (`server/oldHits/tune.ts`, `src/lib/tune.ts`). Every note and rest of the sheet, ties held, in the order of bars the chords page plays. It is in a file of its own, `public/old-hits/tune/<song>.json`, half a kilobyte each and 167 KB in all, fetched when the tab is opened and not by the chords page or the strum. Each written bar is there once.
  Notes before the first bar end where it begins: where they are less than whole beats a rest comes first. (Before, such words stood half a beat early; 35 songs' moved. La Marseillaise and Mary's a Grand Old Name have a beat more there, and On Top of Old Smoky its fourth.)
  Left out: 19 grace notes in 6 songs (the hint says so), and one trill, one mordent and one tremolo (the note itself is there). What the sheet has for a second voice (Play a Simple Melody, Beautiful Ohio) isn't shown.
- **Its words on the tape** (`stretched`, src/lib/scoreLayout.ts). Each syllable begins at its note, each chord's name at its moment. Where they are closer than they are wide the tape is drawn wider there, so it runs faster past them. (They used to be pushed to the right, and in wordy songs never caught up.) In all 342 songs, on a phone and a desktop screen: 22,613 of
  22,615 syllables within 1 px of their note, the other two those named under "The check"; none over another. Other tabs' words are still pushed.
- **Its frets** (`server/oldHits/fingers.ts`). The tune is moved by whole octaves into the first four frets, the higher octave if two fit: 338 stand an octave under the sheet, as guitar music is read anyway, 3 two octaves, 1 as written. Then the way over the neck that asks least of the hand is taken: four frets lie under it, and moving it, jumping strings and going up cost.
  Only Deep River leaves the first four frets, for the fifth.
- **The check.** `scripts/check_tunes.py` reads the sheets again, with other code for the XML and for repeats, and holds the tab the page draws against them:

```
npx vite-node -c scripts/song.config.ts scripts/tunes-dump.ts > <dump>
python3 -I scripts/check_tunes.py <the anthology's .xml files> <dump>
```

  27,321 notes of 342 songs: every pitch class, step, moment and length is the sheet's. 22,615 syllables have a note each, but for one in Beale Street Blues (under a rest in the sheet) and one in Look for the Silver Lining (missing there, put in by hand). Spoilt on purpose, one note in each of 40 songs, by pitch, octave, moment, length or left out, it named all 40 each time. Nobody has played them on a guitar.

**More words** (`server/oldHits/likely.ts`, `loose.ts`; `scripts/more-words.ts`). The two rules above leave 542 songs without words (424 of McGill's, 118 of the corpus). Why, by LRCLIB's answers then: it has nothing under the name (2), only says that the song is played (6) or only words
without times (19); versions with times, none as long as the recording (44); some as long, but there are too few marks to tell (48), they don't agree with the marked voice or the notes (362), aren't steady (46), or two differ (15). Mostly the marks were wanting, not the words: a voice
nobody marked, a first "yeah" before the verse.

```
npx vite-node -c scripts/song.config.ts scripts/more-words.ts <McGill-Billboard> <index.csv> <rock_corpus_v2-1> <rs200.txt> <McGill's kept answers> <the corpus's> <a third folder outside the repo> [--ask]   # → data/more-words.json, data/loose-words.json
```

- **Likely, not within limits.** For each line of a version it is asked how far it would have to be moved, by what is usual in songs whose words are proved: in McGill's, where a line begins in a line of bars and in what sort of part (the marked voice isn't asked); in the corpus, how near to a note after a rest, and how many notes its syllables
  have. All lines are asked at once, and the distance may change inside a song, seldom. In McGill's songs that is then weighed with what the other versions say, whether lines that come again stand at the same place of parts with the same letter, and how steady they are. Taken is a version that is 70 of 100 likely to have nine of ten lines right (McGill), or whose lines are 95 of 100 sure of their places (the corpus).
- **Asked again**, by the recording's length (LRCLIB's search gives twenty at most) and by other names: brackets, the second artist, without "The", the title alone.
- **How often that is wrong**, each song judged by what was learned from others; a line is wrong when it is over 1 s from where the proved words have it:

  | tried on | taken | lines wrong | songs with over a fifth of their lines wrong |
  |---|---|---|---|
  | McGill's 315 proved songs, by parts | 249 | 2.5% | 10 |
  | the corpus's 72, by parts alone; the notes say what is right | 50 | 3.5% | 2 |
  | the 92 of the corpus the rule before had refused, likewise | 48 | 4.4% | 4 |
  | the corpus's 72 by McGill's rule before, likewise | 15 to 22 | 4 to 13% | 1 to 4 |
  | the corpus's 72, by notes | 70 | 2.1% | 4 |

  Where LRCLIB has no version with the right times both are much worse: of 315 songs 41 are taken with 19.5% of their lines wrong (45 with 38% by the rule before); by notes 34 of 72 with 11.3% (7 with 13% before): so more songs get wrong words there than before, though fewer lines of each. What is right is itself what the older rules took, so a few of these may be their mistakes. Nobody has listened to any of it.
  Left out of these rates are versions that were taken but can't be held against the proved words, mostly the same words cut into other lines: 2, 3, 4 and 2 songs, in the order of the table without its fourth row.
- **Another cut** moved piece by piece was tried on McGill's songs and left out: of 163 proved songs with such versions 32 were taken with 5.5% of the lines wrong, and of the 66 songs that needed it none was likely enough.
- **Words without times** (`loose` in the song's file). Where no version is likely enough, but most of those under this title and artist have the same words, the page shows them after the chords, verse by verse, and says that they aren't timed and that the recording may have fewer or more of them. A line over the first chord goes there; while it plays they stay in view until the chords are scrolled to.
  Tried on the 380 proved songs: 379 have some, and in 4 less than 70 of 100 of them are the proved ones (longer or shorter tellings of the same song). `/api/lyrics?version=…&plain=1` gives them; nothing of them is in the repo.
- **Nobody sings** (`played`): no voice is marked, and most who gave the song to LRCLIB say it is instrumental, or two or more name a record of instrumentals it is on: Floyd Cramer's "Last Date" has 21 entries there, all with the words others sing to the tune. The page says "instrumental". Where no voice is marked and there are words all the same, the script names the song: those are to be looked at by hand.
  A song with a marked voice that most call instrumental has neither ("Hocus Pocus": yodelling).
- **Only what is sung** (`src/lib/onlySung.ts`). People's words also hold "Verse 1:", "(Repeat to fade)", credits, adverts, a heading. The page drops those, in words with times and without, of every song whose words come with its chords; a line in doubt stays. The counts in the files are of all lines, so that this rule can change without them.
- **By hand** (`RATHER`, `LEAVE` in the script): two songs whose usual words end in talk from a concert or a rehearsal take another version; "Secret Love" by Freddy Fender has none, as all its words there are another song's; "Unforgettable" is without its first line, which stood twice, once in the intro.

**What the page does** (`src/lib/oldHits.ts`, `hitEar`): the file becomes what a song by ear has, so chords page, tab and player are the same ones. With no recording the page's guitar plays, each chord for as long as in the song. A visitor can
give a sound file of their own ("your file" under sound, or dropped on the page). It stays in that browser (`src/components/playFile.tsx`); the page listens for where the chords start in it (`src/lib/findStart.ts`, within 20 s) and says so when they aren't
the ones in the file; "starts" moves them by tenths of a second. On the catalog's eleven recordings, with their own chords, it found the start within 0.1 s each time and turned another song's chords away each time.

`src/lib/oldHits.test.ts` goes through every file: bars of the right length, rising times, every chord drawn, and every shape on sheet and tab sounding the chord it is named for.

### Overall

- `chords` and `tab` (one verdict each):
  - `synced`: the stage passed, or only caveated gates warned, and the recording didn't fail.
  - `synced-beats-unreliable`: as `synced`, but one of the caveats is `beats`.
  - `synced-approx` (tab only): the part's onset gate is blind, and the independent placement checks confirm it (caveat `approx`; see *tab*). Shown as "timing approximate".
  - `unsynced`: otherwise.
  - `none`: there was nothing to sync (no sheet, no tab). A sheet or tab with no recording to line it up with is `unsynced`.
- `recording`: `ok`, `ok-other-cut`, `ok-unlisted-cut`, `unverified`, `fail` or `none`.
- `stems`: `ok` or `none`.
- A failed recording makes everything after it unsynced. Stages that passed on their own are then listed in `overall.blocked`, so a repair redoes the recording, not them.

### Current verdicts

Milestone 1 → today (PIPELINE 5) (chords, tab, recording):

| song | milestone 1 | today | what changed it |
|---|---|---|---|
| Wicked Game | synced, synced, ok | synced, synced, ok | – (numbers up: harmonic chroma) |
| First Love / Late Spring | synced, synced, ok | synced, synced, ok | since 078f7ea on Mitski's own YouTube upload (official audio), the same recording as the label's copy by fingerprint; sung-pitch match 0.734 → 0.636 |
| Aerials | synced-beats-unreliable, unsynced (crash), ok | synced, synced, ok | beat-grid repair (107.7 → 161.5 vs 159); tab on the tempo map's main tempo (161 instead of the intro's 74); since 62b4482 on the band's own YouTube upload (it replaced bassyt's copy: no verdict worse) |
| The Man Who Sold the World | synced, synced, ok-unlisted-cut | synced, unsynced, ok-other-cut | the recording was a tribute band's cover (see *Nirvana*); now Nirvana's own MTV Unplugged upload, requested from YouTube (217.9 s: the uploads' 218.5 s, a secondary version beside 261 s); its tab fails kick/snare z (2.03) |
| Never Too Late | unsynced, unsynced, fail | synced, synced-approx, ok | since c9b316f on the band's own YouTube upload: the same recording as poisxn's copy by fingerprint, but a clean one; on it the same sheet passes (fit − even 0.314, bass right 0.877) and the tab's placement is confirmed with its attacks blind (onset 0.128, kick/snare z 6.07) |
| Iss Tarah | unsynced, none, fail | unsynced, none, ok | the remix is no longer used; since bc4b3d8 the artist's own YouTube upload, requested by link (323.5 s, in tune); its sheet (UG 6168377, capo 4) fails on it (fit − even 0.115, bass right 0.352) |

Whose recordings: Aerials, The Man Who Sold the World and Iss Tarah are the artists' own YouTube uploads, requested by link (`provenance: 'requester'`, `youtube.channelProvenance: 'artist'`: the channel is the artist's by name and verified). First Love and Never Too Late are the artists' own YouTube uploads chosen by the search (`provenance: 'artist'`). Wicked Game (8 Track Man) is a **third-party** SoundCloud upload that a fingerprint says is **not Chris Isaak's recording** (see *Limitations*); it is kept as it is until the owner decides.

Verdict rule for tabs since PIPELINE 3: `synced` = own gates + placement evidence; `synced-approx` = placement evidence with only the attacks gate failing (drum part required); otherwise `unsynced`, naming the missing or failing evidence.

Run `npm run song -- report` for every number.

What it would take to sync the ones that aren't:

- **Never Too Late.** Its chords sync and its tab is timing approximate on the band's own upload (see the table). Before that, on poisxn's degraded copy of the same recording, both failed (fit − even 0.065, bass right 0.30, onset 0.004) through every repair tried.
- **The Man Who Sold the World (tab).** On Nirvana's MTV Unplugged upload the tab's attacks (0.836), tempo (kick/snare 2.505) and pitch (margin 0.0118 vs p99 0.0094) all say the placement is right, but the brushed, quiet kit gives kick/snare z 2.03 at ±1 beat, under 3, so the beat offset isn't confirmed (see *Limitations*).
- **Iss Tarah.** The recording is the artist's own upload; the song's sheet (UG 6168377, capo 4) fails on it (fit − even 0.115 against 0.12, bass right 0.352 against 0.5). Another version (6186683, capo 0, unrated) passes by a hair (0.429 / 0.543 / margin 0.025); the two sound in the same key (sheetKey: offset 0, margin 0.119) but voice it differently (5 against 10 distinct chords). A request that refreshes the chords, or links that sheet, would choose it; a recording-only request keeps the song's sheet. It has no Songsterr transcription; a flat.io or Songsterr link (`--tab`) would give it a tab.

## Adding a song

```bash
npm run song -- resolve "Artist" "Title" [--chords <UG url>] [--tab <songsterr or flat.io url>] [--audio <link or file>]
npm run song -- resolve "Artist" "Title" --refresh recording   # choose again on purpose (also chords, tab, reference, all)
npm run song -- repair <id>…        # run the repairs again on a pinned recipe (resolve already runs them)
npm run song -- build <id>          # prints the gate table; writes data/songs/<id>.report.json
npm run song -- words <id>…         # where a built song's words belong on its recording, into its report; nothing else of it changes
npm run song -- report [<id>…]      # songs side by side, one row per gate
npm run song -- verify [<id>…] [--keep]   # rebuild from the recipe in an empty cache, compare with the committed report
npm run song -- build <id> --tab-part <n> --out <file>   # throwaway: another Songsterr part, not saved as the song
```

`resolve` runs the whole sequence: choose, repair, validate, build, and writes the recipe and the report together at the end (temporary file, then rename), so a failed run leaves nothing half written. The same sequence is a function for the app's job runner: `requestSong(artist, title, opts, log, onStage)` in `server/pipeline/song.ts`, with `rebuildSong(id)` (build only, writes nothing) and `writeSong(recipe, report)`. Pages send the aligner exactly what the stages send: `chordsRequestFor(recipe, harmonicPath)` and `tabRequestFor(recipe, partIndex?)` in `build.ts`. Demucs runs one at a time per user account on the machine, across the pipeline's and the app's processes: the lock is a file in the OS temporary folder (`fretboard-demucs.lock`; on macOS that folder is per user), records Demucs' process group, and is taken over by rename when its holder is dead. A Demucs started by hand, or by another user, isn't counted. It matters for determinism: two Demucs runs at once on the Apple GPU gave stems that differ from each other and from a run alone (see *Determinism and verify*).

Commit both files under `data/songs/`. A song that already has a recipe keeps everything it pins: `resolve` re-chooses only what `--refresh` names (or what a new `--chords` / `--tab` / `--audio` link replaces), and `build` never searches. `resolve` uses these rules:

- **Recording:** see *Choosing the recording* below.
- **Chords:** the UG search row that is this artist and title (`src/lib/sheetMatch.ts`), best version by rating × votes. The learning list's links win for its songs.
- **Tab:** Songsterr's same-artist, same-title song and its popular guitar part.
- **Reference:** Songsterr's tempo map, YouTube search metadata, and MusicBrainz (with a generic User-Agent).

Probe results are cached in `.cache/pipeline/<id>/`, and aligner results share the app's `.cache/sync/`, keyed by the content (sha256) of every file a request names, the scripts and the pinned Python environment, never by a path. `FRETBOARD_CACHE=<dir>` moves the whole cache. A rebuild after a threshold change takes seconds; a song from nothing takes a few minutes (see *Determinism and verify*).

## Evaluation set

`data/eval/requests.json` holds 17 requests: the grader's 11 unseen songs (Good Riddance requested with the link of another song's sheet, as the grader did), Basket Case again with a chord sheet written in other shapes (link 158367), Hallelujah, Do I Wanna Know, Archie Marry Me, Nobody and Creep. `data/eval/expectations.json` says what must hold for each, and why:

- uploaders and accounts that must never be chosen (covers and clipped copies found by the grader);
- recording none, or the artist's own (Hurt, Fast Car, Nobody, Creep, Everlong);
- a length the recording must have, or none (Basket Case's complete cut, Archie's release length); Hallelujah: the album cut (~413 s), or else the artist's own upload of another cut labelled `ok-other-cut` (the Grace take was not found on an artist channel, by the search or by the album query);
- what a none must say (Stand By Me: the artist's own SoundCloud uploads are DRM-protected), and plain `ok` only on the artist's own upload (Stand By Me and House of the Rising Sun: on SoundCloud alone their only full-length uploads were third parties' other cuts, whose honest ceiling is `ok-other-cut`; YouTube now finds the artists' own at the primary length);
- Basket Case on sheet 158367 (G shapes): the recording must still be the 181.5 s cut, and the chords either sync with `displayTranspose` −4 or are unsynced for a named chord gate, never synced at 0;
- a request that must be refused (Good Riddance with another song's sheet);
- two controls on every tab with a drum part: the placement time-scaled ×1.02, and the tab placed on another song's recording, must never be confirmed by the placement checks.

```bash
npm run song -- eval [<id>…]   # requests each from nothing in .cache/eval (its own cache and songs folder), checks every expectation
```

It never touches the live cache or `data/songs` (`FRETBOARD_CACHE`, `FRETBOARD_SONGS`, `FRETBOARD_SONGS_OUT` point into `.cache/eval`), prints pass or MISS per expectation, and exits non-zero on any miss. Expectations are outcomes, not thresholds: a miss is a finding, a rule or an expectation that asserted too much, never a number to adjust until it passes.

**What a full run costs:** the first run with YouTube searched, every request choosing and downloading anew: 1 h 15 min wall (96 min of CPU user time), on an Apple-silicon laptop, about 15 minutes of it beside other work. A run reusing `.cache/eval`'s downloads and splits (choices still made anew, `--refresh all`): about 24 min. The SoundCloud-only set before YouTube: 55 min 41 s. A request with no recording ends in seconds; one with a new recording 3–8 min (the two Demucs splits). One subset: `npm run song -- eval <id>…`. **YouTube's search results vary between runs:** Do I Wanna Know's album query found the album audio (274 s, matching the primary group) on the artist's verified channel in one run and not in the next, which then chose the official video's 266 s cut (`ok-other-cut`); its expectation (266 s) passes on the second and missed on the first.

## Reproducing from an empty cache

**For a grader:** for every song, compare the chosen recording's uploader, title, length and key (`recording.keyCheck`, the chords' `shiftSource`) against the sheet's declared key and the primary version. Any scan override (`shiftSource: 'scan'`), key vouched for by something other than the requester, or `ok-other-cut` / `ok-unlisted-cut` recording deserves a human look.

```bash
npm ci
npm run song -- verify                     # all songs: rebuild each from its recipe in an empty temporary cache, compare with data/songs
npm run song -- verify <id> --keep         # one song; keep the fresh cache to look at
FRETBOARD_CACHE=/tmp/fresh npm run song -- resolve "Artist" "Title"   # an unseen song from nothing (writes data/songs/<id>.*)
npm run song -- report                     # every gate's raw number, songs side by side
npm run song -- eval                       # the evaluation set, in its own cache
```

Needs `uv` (it fetches Python 3.11.17 and the pinned packages), `ffmpeg` and `yt-dlp` (Homebrew), and network access to SoundCloud, Ultimate Guitar, Songsterr, YouTube search metadata and MusicBrainz. Demucs uses the Apple GPU when it can (the device is recorded). A fresh song took 179–468 s in the runs measured (the grader's and ours), typically about 5 minutes; most of it is the two Demucs splits, and a song waits for any other song's Demucs.

## Recording sources

In the order they are tried:

1. **The requester's link or file** (`--audio`, a file dropped on the song's page). Used as asked and judged like any other (never dropped: a failing one is `unverified`). `provenance: 'requester'`.
2. **YouTube**, searched (on with `FRETBOARD_YOUTUBE=on` until its evaluation run is accepted; see *Evaluation set*). Metadata of "<artist> <title>" (10 results) and "<artist> <title> topic" (5, which surfaces the artist's auto-generated release audio); a result without a channel is looked up on its own page.
3. **SoundCloud**, searched (15 results), as before.

**Whose YouTube channel** (`youtubeChannelProvenance`, server/sourcePick.ts, tested): after folding case, accents, punctuation, spaces and a leading "the", the channel is the artist's when it is "<Artist> - Topic" (YouTube's channel of the artist's releases), "<Artist>VEVO", or the artist's own name (or "<artist> official / music / band", "official <artist>", as for a SoundCloud account). Anything else is `third-party`. A name can be taken by anyone; nothing more is checked (fingerprinting would be the real proof, see *What the recording gates do NOT prove*).

**Downloading from YouTube** (`downloadYouTube`, server/audio.ts): one video (`--no-playlist`), under 22 minutes and 300 MB; the audio format by a fixed rule, `251/bestaudio[vcodec=none]/bestaudio` (Opus ~130–160 kbps when offered), and the id of the format taken is pinned; then the same transcode as a dropped file (`TRANSCODE_ARGS`: AAC 256 kbps, 44.1 kHz, no video, no metadata, bit-exact). The recipe keeps `recording.youtube`: video id, channel, channel id, the format (id, container, codec, bitrate), the downloaded stream's sha256 before the transcode, and whose channel it is. verify and a rebuild fetch the same video id in the same format again; the same video fetched twice (two link forms) gave the same stream and the same file.

**When YouTube refuses this network** ("Sign in to confirm you're not a bot", a consent page; a VPN often causes it): nothing tries to get around it (no cookies, no other clients, no disguised retries). A requester's YouTube link: the request goes on without a recording and says "YouTube is refusing downloads from this network right now (a VPN often causes this) · try again later, or drop the audio file". The search: SoundCloud's results are used as before, the refused candidates don't use up a download, and `recording.sources` / `recordingNone.sources` (`{ youtube: 'ok' | 'refused' | 'failed' | 'off', soundcloud }`, also in the report's recording measurements) say so once. **Whether YouTube can be used at all depends on the network the pipeline runs on**: the same request can choose a YouTube upload on one network and a SoundCloud one (or none) behind a VPN.

## Choosing the recording

`server/sourcePick.ts` (pure, shared with the app) and `server/pipeline/recording.ts`:

1. **Search** YouTube (when on) and SoundCloud, metadata only.
2. **Filter.** A hit is not the song when it is shorter than 90 s, scores below 0.8 (title words + artist), or its title adds a word that says it is something else. Only what the title adds to the song's own name is judged ("Live Forever" may be the song), as whole words, after Unicode folding (fancy "math" letters, full-width, small capitals, accents), so "Oliver" is not "live" and "edition" is not "edit". The words: remix, flip, remodel, rework, edit, extended, mashup or " x " between titles; sped / speed up / slowed / reverb / nightcore / 8d / bass boosted; cover, tribute, karaoke, instrumental, lo-fi; live, unplugged, session, demo; acoustic, vinyl, "(electric / piano / … version)"; drop tunings; "skip a minute", loops, hours, tutorials; "на русском". Also "Performer - Song (Artist)", another performer credited first, and "Song (Artist)" uploaded by anyone but the artist (credited the way a cover is). Recon: Wicked Game's "Spyglass - … (Chris Isaak)" is 292 s, the album's length, and would otherwise be ranked first. Since PIPELINE 5 the same words are looked for in the upload's **description, genre, tags and account name** (a cover account, a "tribute" band, "acoustic cover … by …" in the description), and "type beat", "prod by" and "freestyle" mean it is not the song. Measured over the 19 songs' searches (274 hits), the bracket-credit rule refused 7: Hurt (Torben Otten), 99 Luftballons (El Frocco), Someone Like You (Tylerinacoma), Blackbird (Razor Blade Vendors), Hallelujah (Leed, "커버" = cover; billions-and-billions) and The Man Who Sold the World (Old Iscool). Five say or show they are other performances (by description, a cover in another key, or the performer's name leading the track's address), Razor Blade Vendors is a band's account with a 132.5 s take; **one, Tylerinacoma's 291.4 s "Someone Like You (Adele)" from a personal account with no description, could be an honest rip.** The rule costs that.
3. **Rank** by evidence available before downloading: a listed length that matches some known version (within 2%) first; among those, **whose upload** (`sourceTier`): the artist's release audio on YouTube ("Provided to YouTube by …", or a "- Topic" channel), then the artist's own audio (an official audio or lyric upload on the artist's channel, or the artist's SoundCloud account), then the artist's official video (by its title, in other languages too, or a description that opens by saying so), then anyone else's upload on either site; then the **primary** version before a secondary one, then score, then closeness to the nearest version. So an artist's upload of another cut ranks above a third party's copy of the primary length: an identity we can read beats a length match we can't verify, and the other cut is labelled `ok-other-cut`, never plain ok. An official video is a recording like any other: it must match a known version by length, and a video cut that matches only the video's length is `ok-other-cut`. The artist's own YouTube channel is screened by its titles only (its descriptions advertise remixes, tours and covers of other songs); anyone else's upload, on either site, by title and metadata. The **primary version** is the group of known lengths (within 2% of each other) with the most releases and uploads behind it: MusicBrainz recordings plus YouTube uploads, counted one by one. Ties go to the group with more independent sources, then the one with the tab's own length, then an official YouTube upload. Songsterr's tempo map carries no weight of its own (a transcription is often of a shorter or longer take: Basket Case's tab says 175.2 s, against 10 releases and 2 uploads at 181.5 s), and a YouTube link the requester gave counts only beside another upload of the same length. With many MusicBrainz lengths (compilations, radio edits, live takes) almost any upload matches *some* version; only the primary one counts as plain evidence. A length more than 8% from every known version can't match and can't be an unlisted cut, so it isn't downloaded (a 12-minute medley).
4. **Download and probe** at most 4 in rank order (into `.cache/pipeline/<id>/candidates/`). An upload SoundCloud protects with DRM can't be fetched; it doesn't use up one of the 4, and when it was the artist's own, the none message says so (Stand By Me). One that matches a known version within 2% and is sane passes the probe (its tuning is recorded; off concert pitch is a warning). With no known version at all, the first sane, in-tune one passes and the build calls it `unverified`.
5. **Key check.** A candidate that passes the probe is measured with the chord scan against the sheet's declared shift (capo + tuning). If the scan's best is another shift by ≥ 0.05 and the candidate matches the **primary** length, the sheet's other versions are asked first, by sounding content: if one sounds in the recording's key, it is the requested sheet that is written in other shapes, and the recording is kept (`keyCheck.vouchedBy`; the chords then use the scan's shift and the page shows them transposed). Otherwise it is passed over as probably another performance and the next candidate is tried. A candidate whose scan prefers another shift by less than 0.05 has an **inconclusive** key, not an agreeing one: it is not taken while a primary-length upload was passed over only on its key. (Found by the evaluation set: Basket Case requested with a sheet in G shapes threw out the right 179.7 s upload and took a 172.1 s secondary cut, 0.23 semitone off, whose key was only inconclusive.) If only such candidates remain, one is taken only when something independent vouches for its key (a second, different upload in the same key; another version of the sheet declaring it); otherwise the recording is `none`: "the only recordings found are in a different key from the song's chord sheet: probably other performances; add a link or a file".
6. **Unlisted cut.** If none passes outright, each probed candidate **uploaded by the artist** that is in tune and within 8% of a known version is built (reference, recording, chords, tab) on its own file; one whose chords or tab pass every hard gate qualifies (`clearedBy`). The one with the most evidence, then the closest, is taken. A third-party upload is not eligible ("not eligible as an unlisted cut: a third-party upload that matches no known length"): content can't tell a faithful cover from the record (see *Nirvana*).
7. **None.** Otherwise `recipe.recording` is null and `recipe.recordingNone.message` says what was found and how to supply a recording.

Every candidate goes into the recipe with its rank, its listed length's version match, its probe numbers (sha256, length, tuning, matched version) and its decision. The chosen file is installed as the track (`installTrack`), which drops the old file's stems, mixes and aligner results.

**Requester's recording (`--audio`).** A local file, a YouTube video link, or any other link yt-dlp reads (see *Recording sources*); the recipe keeps a file's name and sha256, never its path. The requester's recording is probed and judged like any other, and is meant never to be dropped: when it fails its gates it is used with verdict `unverified` and the reasons shown. When both its length and the chord sheet's key disagree with it, the message says it looks like a different song than the chord sheet and tab. (Until 6670cb5 every `--audio` run crashed instead, failing recipe validation on an internal probe flag; the grader found it.)

**The app.** It plays the recipe's recording, and none when the recipe found none. A request from the app runs this same pipeline in a scratch space (`requestSongScratch`, `server/pipeline/scratch.ts`): the live song is untouched until the result is promoted, and the app keeps the old song when the new result is worse.

### Chord timing from the tab: measured, not enabled

The sheet's chords can be aligned to the tab's per-beat pitch classes (symbol to symbol) and timed by the tab's placement, avoiding chroma. As a positive control on the songs whose audio-aligned chords pass:

| song | median \|Δ\| vs audio-aligned chord times | within ½ beat | within 1 bar | sheet↔tab agreement | same chords, scrambled order (reversed / rotated / shuffled) |
|---|---|---|---|---|---|
| Wicked Game | 0.000 s | 0.98 | 1.00 | 0.963 | 0.889 / 0.965 / 0.933 |
| Nirvana | 0.000 s | 0.78 | 0.83 | 0.907 | 0.845 / 0.837 / 0.831 |
| Aerials | 0.011 s | 0.68 | 0.91 | 0.764 | 0.720 / 0.737 / 0.704 |
| Never Too Late | 0.400 s (vs its failing audio alignment) | 0.37 | 0.94 | 0.785 | 0.718 / 0.762 / 0.724 |

Not enabled: on Aerials one chord in three lands more than half a beat from the audio alignment, Wicked Game's agreement can't tell its sheet from the same loop rotated, and the only song it was meant for (Never Too Late) has no tab placement it could use. The code was removed; nothing in a recipe refers to it.

### Limitations

- **Recommendations not acted on (need more unseen songs and listening):** promoting a tab whose grid is confirmed by drums + pitch + kick/snare but whose attacks gate fails from "timing approximate" to plain `synced` (Archie passes all checks; Do I Wanna Know shows the checks can disagree); loosening the 0.12-semitone tuning gate, which rejected one Mitski – Nobody candidate at exactly 0.12; preferring the album cut when a recording matches a radio edit and the tab is the album version (Hallelujah).

- **Never Too Late's lesson:** the chords and tab failed on a degraded copy of the right recording, not on another master: poisxn's copy fingerprints as the band's own upload (395 hashes at offset −0.16 s, speed 1.0, 13/13 excerpts) but with a fraction of the matching hashes a clean copy gives (First Love's: 6,942), and on the band's upload the same sheet and tab come out chords synced and tab synced-approx. A whole stage of repairs went into a recording whose problem was its encode, which no gate measured.
- **Never Too Late** (before its re-resolve) stayed unsynced: a dense distorted mix, where the low-band drum onsets are flat (the kick bleeds into bass and guitar) and power chords blur pitch (its tab beats its own fifth-transposed copy by only 0.049), so neither the chords nor the tab can be confirmed. The recording itself is right.
- **`synced-approx` has been earned by none of the six songs.** It was calibrated on three songs that didn't need it. Its first out-of-sample run, frozen rule, nothing adjusted afterwards: Alvvays – Archie, Marry Me (not committed as a song), whose lead-guitar tab fails onsetWithin60ms at 0.24 with the grid locked and placement 7–195.3 of 196.6 s, came out `synced-approx`: drum ratio 2.12, pitch margin 0.071 vs its null p99 0.011 (23 feasible shifts), kick/snare z 7.88. That is one song; nobody has listened to check it. The second out-of-sample run, Arctic Monkeys – Do I Wanna Know (requested through the app's job runner; lead-guitar tab at onsetWithin60ms 0.328, grid locked, span 0.3% off), stays `unsynced`: drum ratio 3.77 and pitch margin 0.138 vs its null p99 0.041 pass, but kick/snare z is 1.22 at +1 beat and 1.62 at −1 (its kicks fall on most eighths, 0.81–0.85 at every shift, and its 68 snare notes fit −1 beat slightly better than the placement: 0.56 vs 0.49), so the beat offset is not confirmed.
- All thresholds were set on these six songs (see `thresholds.ts`). **Nirvana's numbers among them were measured on a cover**: until PIPELINE 5 its recording was a tribute band's upload, so they show that a faithful cover passes the gates, not that the original does. **Wicked Game's were measured on a recording that is not Chris Isaak's**: a landmark fingerprint finds no match between the catalog's copy (8 Track Man, SoundCloud, 290.3 s, in tune) and Isaak's own release audio on YouTube (4 hashes in the best offset bin, 0 of 19 excerpts), while that release matches two independent uploads of the record (a lyric upload: 230 hashes, 19/19 excerpts; the 1989 video edit: 74 hashes, 11/15). Wicked Game was one of the two "polished" songs that every threshold was first set against. The only known-right positive control left for the tab grid rule is Aerials, on the band's own upload.
- **A quiet, brushed acoustic kit can't be confirmed by kick/snare.** On Nirvana's MTV Unplugged upload the tab's attacks (onsetWithin60ms 0.836), tempo (kick/snare tempo 2.505) and pitch (margin 0.0118 over p99 0.0094) say the placement is right, but kick/snare z at ±1 beat is 2.03, under 3: the tab is `unsynced`. The rule is left as it is.
  - *Recommendation, not built:* when kick/snare is inconclusive but not contradicting (0 < z < 3 at both ±1, never negative), take the bass part's note attacks on the bass stem (`noteAttacks`, already measured per part on the shared grid) at the placement against the same at ±1 beat as second evidence, with a McNemar z like kick/snare's. Before adopting it: the same controls as grid v2 (×0.98 / ×1.02, every tab on another song's recording, ±1–3 beats) must stay unconfirmed on every song, it must not confirm Wonderwall's placement (kick/snare z −7.3: a beat off), Do I Wanna Know (z 1.2) must be listened to before it counts either way, and it needs at least two more acoustic songs known right by listening besides the Unplugged Nirvana.

### What the gates let through, and how it was caught: Hallelujah

Jeff Buckley – Hallelujah, requested through the app (PIPELINE 3), came out "recording ok, chords synced" on **John Ward's own cover** in another key. Two of our rules did it:

1. Rank 1 was "Hallelujah - Jeff Buckley" by Mistsir, 412.3 s, the album cut to −0.2%. It was rejected as "out of tune by 0.14 semitone (a sped-up or pitch-shifted copy)". It is the original: the record sits off concert pitch, and a copy sped up enough to move 0.14 semitone would be 0.8% shorter, not 0.2%.
2. Rank 2, 257.7 s by John Ward (a musician's own account), was taken because its length sits within 2% of one of 23 MusicBrainz lengths (a 256 s radio edit).
3. Its key is 4 semitones from the sheet's (UG capo 6, header capo 6; scan +2 at 0.745, +6 at 0.383). The scan-override repair concluded the sheet's capo note was wrong and rewrote the shift to +2, and every chord gate then passed: **the gates measured a consistent alignment of the sheet to the wrong performance**.

It was caught by a person reading the recipe (uploader, length vs the tab's 420 s, a 4-semitone key override). The fixes (M2d): tuning no longer rejects a recording whose length matches; the key disagreement counts against the recording unless something vouches for it; a match to a secondary length ranks after the primary one and is never plain ok. Re-resolved, Hallelujah has the album cut (key +5, vouched by another UG version with capo 5); its chords and tab are honestly unsynced for other reasons.

What now catches each kind of wrong recording, and what nothing catches:

- a speed change (sped up, slowed, nightcore): the length (every one seen is 5%+ off);
- a whole-semitone pitch shift, or another performance in another key: the key check against the sheet;
- another performance in the **same** key at the same length (a faithful cover): only the title / uploader filter and ranking (see below);
- a fractional pitch shift at unchanged length (pitch-shifted without time change, < 2% worth): **nothing**. The tuning offset is now only a warning when the length matches.

### The same, again: Nirvana

The Man Who Sold the World was in the catalog from milestone 1 as `ok-unlisted-cut`: "The Man Who Sold The World" by **Lithium/Nirvana**, 209.9 s (3.2% from the nearest known version), in tune, cleared because **both the chords and the tab passed every gate on it**. The grader opened the upload: its description calls it an acoustic cover "Nirvana Style" by Lithium, a tribute band. The pipeline's own unlisted-cut rule accepted a third-party cover **because** the content passed: content gates measure that the sheet and the tab fit the recording, and a faithful cover fits them as well as the record does. That is the same failure as Hallelujah's, by another door.

Fixes (PIPELINE 5): the description, genre, tags and account are read for cover words (Lithium's is refused by its description); an unlisted cut can be cleared by content only for an upload by the artist, a label or the requester, never a third party's. Re-resolved, the song has no recording (see *Current verdicts*).

**Content gates must never clear a length mismatch on a third-party upload.**

### What the recording gates do NOT prove

The gates establish "a recording of this song at the right speed and key", not "the original artist's recording". A faithful cover at the same length and pitch passes the length and tuning gates, and passes the chords and tab gates too (Nirvana). The defences against it are the title and metadata filter (another performer credited, "cover", "tribute", in the title, description, tags or account), the ranking (the artist as uploader scores higher), and `provenance`, which says whose upload it is without proving anything about a third party's. A cover titled exactly like the original, with no telling description, uploaded by someone else at the original's length, would still be taken, and the page would say only "uploaded by <name>".

This is **not an edge case**. In the grader's run of 11 unseen songs, 2 to 4 of the 7 recordings chosen by search were other performances or wrong copies: Hurt (Torben Otten's own cover), 99 Luftballons (El Frocco's cover), Wonderwall (an account named as a cover band's), and Basket Case (a clipped 173.7 s copy chosen when the tab's length outvoted the releases). All four are refused now, by rules written after seeing them; the next unseen song can bring a new kind. Every recording in the catalog today is third-party, and none is proven.

The proper fix is audio fingerprinting: Chromaprint's `fpcalc` on the downloaded file, then an AcoustID lookup, which gives a MusicBrainz recording id to compare with the song's. It needs an AcoustID API key and a system package (`chromaprint`), so it is the owner's decision; it is not built.

**Recommendation, not built: a same-recording fingerprint against an artist-channel upload as identity proof.** With YouTube searched, the artist's own upload is usually there to compare with, so a third-party copy (or a requester's file) could be recorded as "the same recording as the artist's upload" instead of "uploaded by <name>, not proven". A landmark fingerprint (spectrogram peak pairs hashed and matched on one time offset, Wang 2003; rule fixed before any pair was scored: ≥ 20 hashes in the best offset bin and ≥ 8× the 99.5th percentile of the other bins, plus a speed-scanned variant) gave, on today's pairs: First Love, the label's SoundCloud copy against Mitski's official audio, 6,942 hashes at offset −0.44 s, speed 1.0, 17/18 excerpts: the same recording; Never Too Late, poisxn's copy against the band's upload, 395 hashes at −0.16 s, speed 1.0, 13/13 excerpts: the same recording, degraded; Wicked Game, 8 Track Man's copy against Isaak's release audio, 4 hashes, 0/19 excerpts, nothing at any speed: not the same recording, while Isaak's release matches two other independent uploads of the record (230 hashes, 19/19; the 1989 video edit, 74 hashes, 11/15). The experiment that built it also matched re-encodes and trims and refused every cover it was given, the Lithium tribute included. Before building it in: the same rule on every catalog and evaluation song against its artist upload, with the covers the graders found as negatives; a fixed place in the recipe for the match (hashes, offset, speed, the artist upload's video id); and the decision of what a non-match does to a verdict (at least: never plain ok).

## Determinism and verify

What makes two builds of one recipe the same:

- **Python.** Exactly Python 3.11.17 and every package pinned (`scripts/requirements-audio.txt` for the aligner and probes, `scripts/requirements-demucs.txt` for Demucs, both from `uv pip compile`). The lock files' hashes are pinned in `recipe.tools` (`audioEnvLock`, `demucsEnvLock`), next to the numpy / scipy / numba / librosa / torch versions.
- **Demucs** (both splits) averages 2 time-shifted passes with Python's and torch's generators seeded (`scripts/demucs_seeded.py`, seed 0). Its default, 1 unseeded shift, gives different stems on every run. Measured on the two polished songs (4-stem split, the tab aligner's):

  | setting | repeatable | First Love sungPitchMatch | Wicked Game onsetWithin60ms | 4-stem split time |
  |---|---|---|---|---|
  | default (1 random shift), 3 runs | no (every sha differs) | 0.73 (CPU), 0.738, 0.714 | 0.80 (CPU), 0.797, 0.797 | ~102 s |
  | `--shifts 0` | yes; MPS and CPU differ in bytes, not in these numbers | 0.683 (MPS and CPU) | 0.786 (MPS), 0.791 (CPU) | ~102 s (CPU ~220 s) |
  | **2 seeded shifts (adopted)** | yes (two runs: identical stems) | 0.734 | 0.797 | ~124 s |

  `--shifts 0` cost First Love 0.03–0.05 of sung-pitch match, beyond the default's own spread, so 2 seeded shifts were adopted instead. The stems' residual moved within 0.3 dB (Wicked Game −25.66 → −25.41, First Love −14.8 → −14.52 at 0 shifts). The device (Apple GPU, or the CPU when the GPU fails) and the shifts and seed are recorded per split (`separated.json`, `tools.demucsDevice`).
- **Cache keys** hold the sha256 of every file a request names (a stems folder: its Demucs stems), the scripts and the pinned environment; never a path. A checkout elsewhere, or a fresh cache, computes the same keys.
- **The aligners themselves** give the same numbers for the same files (every re-alignment in this milestone reproduced Wicked Game's and First Love's tab numbers exactly). That holds only if the **stems** are the same, and Demucs on the Apple GPU is not bit-stable under contention: Wicked Game split alone (129 s) gave stems byte-identical to the cache's; two splits of it at the same time (186 s) gave stems that differ from each other and from the one alone, in all four files. Hence the machine-wide Demucs lock (one split at a time), and verify comparing the stems' sha256 first, so a difference is traced to the stems before anything downstream.

`npm run song -- verify [<id>…]` rebuilds each song from its recipe in a child process with an empty cache (`FRETBOARD_CACHE` in a temporary folder): the pinned recording downloaded again, the sheet and tab fetched again, both splits made again, everything aligned again. It compares the fresh report with the committed one (`server/pipeline/verify.ts`):

- the same verdicts and stage statuses, and every gate's verdict;
- every gate's numbers within a tolerance: 0.005 for fractions and fits, 0.5% for values between 10 and 1000 (bpm, seconds, dB; residual ±0.3 dB, loudness ±0.05 dB), counts above 1000 (sample counts) exactly;
- every chord change time and tab bar time within 10 ms;
- an upstream change named as one: the recording downloaded again is another file (re-encoded), the sheet was edited, the transcription moved to another revision. The build then judges what is there now, and verify says why it differs instead of passing a silently different result.

`--keep` leaves the fresh cache in place to inspect; `--device cpu` splits on the CPU. verify reports one of three results per song: **same**; **same result; stems not bit-identical (was the GPU busy?)** when only the stems' bytes differ and every gate, verdict, chord time and bar time is within the tolerances above (exit 0); **DIFFERS** for anything else (exit 1; the 10 ms time tolerance is not widened for stems). verify exits non-zero when any song differs (before 036eb8d it printed DIFFERS and exited 0; the grader found it); an upstream or tools-only difference is named but doesn't count as one.

### Still not deterministic

Every report lists these under `tools.nondeterminism`:

- Apple GPU and CPU give slightly different stems (bytes, not the measured numbers so far). The device is recorded.
- **Bit-identical rebuilds need the Apple GPU to ourselves.** Our Demucs lock only serialises our own splits; any other GPU load on the machine (another project's benchmark was running during a verify) makes the GPU's stems vary, and then gate numbers and chord / bar times can move by tens of milliseconds (First Love: one tab bar of 29 off by 50 ms). `FRETBOARD_DEMUCS_DEVICE=cpu` (or `npm run song -- verify --device cpu`) splits on the CPU only: bit-stable whatever else runs, at ~220 s per split (a whole First Love rebuild: 730 s). It is the setting for a server that must reproduce exactly, and then the committed reports must be built on the CPU too: the device itself moves results. First Love rebuilt on the CPU against its report built on the Apple GPU: sung-pitch match 0.636 → 0.652, one tab bar 100 ms, and one of 119 chord changes 1.2 s.
- A SoundCloud re-download may be a re-encoded file. The sha256 is checked, and verify names it.
- Songsterr and flat.io serve only their latest revision, and UG sheets can be edited. Both are checked; older ones can't be fetched.
- ffmpeg and yt-dlp are whatever Homebrew has (versions recorded). ffmpeg decodes every recording and encodes the 4-stem mp3s.
- Compiled wheels can still differ between CPU architectures.

## Repairs

Rules for every repair:

- A repair changes the **recipe**, recording what it tried and why: a new field or a changed `shiftSource` / `chosenBecause`.
- After a repair, the build runs again unchanged.
- Never hide a gate.
- Re-measure only the stages a repair touches. `overall.blocked` names the stages that only need a new recording.

### By failing gate

**chords** — done in milestone 2 (*Chord repairs*).

**recording: matches a known version / tuning** — done in milestone 2 (*Choosing the recording*). Never Too Late now has poisxn's 206.0 s copy (tuning +0.04); Iss Tarah has none.

**tab** — done in milestone 2 (*tab* above). The placement regression case (Wicked Game's bass part, Songsterr 9797 part 6, at 34–320 s of 290 s) is still the `tab placement` test in `server/pipeline/pipeline.test.ts`.

**stems: residual warn**

- Nothing to repair for the mixer.
- A re-split with `--shifts > 1` might separate more cleanly, at a cost.

### Shared code (no copies)

The pipeline and the app run the same code, so they can't disagree:

- `server/audio.ts`: `run`, `PY`, `DEMUCS_ENV`, `BIN_PATH`, `searchSoundCloud`, `downloadTrack` (one link to one track id) and `syncWithStems` (the aligner with its stems as a parameter; the app's `sync` passes its own choice).
- `server/sourcePick.ts`: how SoundCloud hits are scored and filtered (the app's `findSource` and `resolve`).
- `src/lib/ugSearch.ts`: the search page's `score`, `viewLabel` and `groupHits` (which chords version the app opens).
- `src/lib/track.ts`: `chordSyncRequest` and `notesSyncRequest` (what the chords page and the tab page send to the aligner).

### Not built

- Audio fingerprinting (Chromaprint + AcoustID), the only real proof of a recording's identity: see *What the recording gates do NOT prove*.
- A `label` provenance: nothing tells a label's account from anyone else's yet.

(The request form, its job runner and API, and the app showing every verdict honestly are built by the app: `server/songs/`, `src/`.)
