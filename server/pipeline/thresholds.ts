/**
 * Every number the song pipeline judges by, in one place. CALIBRATED ON 6 SONGS AND NOT YET
 * VALIDATED OUT OF SAMPLE: the same six songs set the numbers and are judged by them. Every report
 * shows each gate's raw value, so a new song's numbers can be read against these directly.
 * They are provisional: each says which
 * measured songs justify it (recon of 2026-11-22: Wicked Game and First Love / Late Spring, the
 * two polished songs; Aerials, The Man Who Sold the World, Never Too Late and Iss Tarah, which
 * today's system gets wrong in different ways). Change a number here, re-run `npm run song --
 * build <id>` (the measurements are cached), and every report is judged again.
 *
 * NIRVANA'S NUMBERS BELOW WERE MEASURED ON A COVER. Until PIPELINE 5 its recording was Lithium's
 * tribute-band upload, so every "right recording" figure quoted for Nirvana here shows that a
 * faithful cover passes, not that the original does. On the band's own MTV Unplugged upload
 * (requested from YouTube, 57d946f): chords at −1 margin 0.133, fit − even 0.202, ranked first 0.93,
 * bass right 0.667; tab onset 0.836, kick/snare tempo 2.505, pitch margin 0.0118 vs p99 0.0094, but
 * kick/snare z 2.03 (unsynced). Nothing was re-tuned on it.
 *
 * WICKED GAME'S NUMBERS BELOW WERE MEASURED ON A RECORDING THAT IS NOT CHRIS ISAAK'S. A landmark
 * fingerprint finds no match between the catalog's copy (8 Track Man, SoundCloud, 290.3 s) and
 * Isaak's own release audio on YouTube (count 4, 0 of 19 excerpts), while that release matches two
 * other independent uploads of the record (a lyric upload and the 1989 video). Every Wicked Game
 * figure quoted here is from that other recording. The only known-right positive left is Aerials,
 * on the band's own upload.
 */
export const THRESHOLDS = {
  reference: {
    /**
     * Two reference lengths agree when within this fraction of each other. Only for the summary
     * number (reference.durationSec, information); the recording is judged against every known
     * version separately (recording.versionTolerance), since a song exists in several cuts.
     */
    agree: 0.03,
  },
  recording: {
    /**
     * The recording must be within this of at least one known version of the song (album, official
     * video, the tab's tempo map…). Right: Aerials 243.6 s vs the official video 244 s (−0.2%).
     * Wrong: Never Too Late 195.5 s vs 207–212 s (−6%), Iss Tarah 202 s vs 324 s (−38%).
     */
    versionTolerance: 0.02,
    /**
     * A recording that matches no known version can still be taken as an unlisted cut of the song
     * when it is in tune, within this of the nearest version, and its chords or tab pass every hard
     * gate. Nirvana's 209.9 s (−3.2% from Songsterr's 216.8 s; chords at −1 and tab both pass) was
     * the case, and it was a tribute band's cover: since PIPELINE 5 only the artist's, a label's or
     * the requester's upload may be cleared this way (judge.ts).
     * Never Too Late's sped-up copy is −5.6% but out of tune (0.19) and its chords fail.
     */
    unlistedCutMax: 0.08,
    /**
     * |librosa.estimate_tuning| in semitones. Right recordings 0.00–0.10 (Nirvana 0.10, Aerials
     * 0.06, the right Never Too Late copy 0.04); the sped-up Never Too Late copy 0.19.
     */
    tuningMaxAbs: 0.12,
    /** Whole-file RMS below this (dBFS) is silence or a broken download. Real masters sit around −10 to −20. */
    minRmsDb: -35,
    /**
     * Share of decoded samples at full scale (|x| ≥ 0.999). Soft: a lossy decode of a loud master
     * overshoots (right recordings: Nirvana 0.014, First Love 0.006, Wicked Game 0.003), so this only
     * flags a badly broken file.
     */
    maxClipFraction: 0.05,
    /** Longest run of digital silence allowed inside the song (s): a gap this long is a broken file. */
    maxSilentRunSec: 10,
  },
  chords: {
    /**
     * Best-minus-second fit of the 12 transpositions. Pass at ≥ scanMargin, warn between, fail below
     * scanMarginFail. Right sheet + right recording: First Love 0.111, Aerials (+3) 0.108, Nirvana (−1)
     * 0.087, Wicked Game only 0.036 (its runner-up is a fifth away, +7: related keys share most notes).
     * This is the gate most likely to false-fail a correct song. Iss Tarah's remix: 0.011.
     */
    scanMargin: 0.03,
    scanMarginFail: 0.02,
    /**
     * The repair takes the scan's best shift over the sheet's declared capo + tuning only when it
     * wins by at least this. Correct songs' declared shift wins by 0.036–0.111; the wrong
     * (sped-up) Never Too Late copy preferred +1 by 0.087, but its recording failed so no repair
     * ran; Iss Tarah's remix preferred −1 by 0.011 (no clear winner: kept). Set above the pass
     * margin so a close call never overrides what the sheet says.
     */
    scanOverrideMargin: 0.05,
    /**
     * fit − evenlySpread at the shift used. Polished songs 0.23–0.25; correct rock (Aerials +3,
     * Nirvana −1) 0.13–0.14; wrong key or recording ≤ 0.10 (Aerials at 0: 0.075, Nirvana at 0: 0.10,
     * the right Never Too Late copy at 0: 0.038, Iss Tarah 0.06).
     */
    fitOverEven: 0.12,
    /**
     * Spot checks: every chord change the aligner placed (milestone 1 checked 8, spread evenly; on
     * Aerials, whose sheet has near-identical slash chords, 8 samples gave 5 or 7 "ranked first"
     * depending only on which 8 were picked, while over all ~200 changes it is 47–48% either way).
     * 999 = all of them.
     */
    spotCount: 999,
    /**
     * Share of the changes where the sheet's chord is ranked first among the song's chords right
     * after the change (harmonic-stem chroma). Correct: Wicked Game 1.00, First Love 0.94, Nirvana
     * (−1) 0.98, Aerials (+3) 0.48 (slash chords sharing notes: C, Em/B, Am, Am/E, G/B). Wrong:
     * Aerials at 0 0.22, Nirvana at 0 0.26, Iss Tarah's remix 0.40, Never Too Late (right copy,
     * sheet unconfirmed) 0.46. A weak test on sheets with look-alike chords, so set low; the bass
     * share below does the separating.
     */
    spotRankMin: 0.4,
    /**
     * Share of the changes whose loudest bass pitch class (32–130 Hz, harmonic stems) is the
     * chord's bass. Correct: 0.99, 0.96, 0.89, Aerials 0.70 (0.82 on the repaired beat grid).
     * Wrong: Aerials at 0 0.17, Nirvana at 0 0.15, Iss Tarah's remix 0.22, Never Too Late 0.30.
     */
    spotBassMin: 0.5,
    /** The aligner's tempo must be within this fraction of a simple ratio of the reference bpm. */
    tempoTolerance: 0.04,
    /** Ratios a beat tracker can lock onto (half / double time, 3:2 for shuffles and 6/8 feels). */
    tempoRatios: [1, 3 / 2, 2, 1 / 2, 2 / 3, 4 / 3, 3 / 4] as number[],
  },
  tab: {
    /**
     * Instrument parts: share of notes within 60 ms of an attack in the instrument stem. Wicked
     * Game lead 0.80, Nirvana 0.84–0.92; Never Too Late on the wrong copy 0.17.
     */
    onsetWithin60ms: 0.7,
    /** Voice parts: share of tab notes on the sung pitch class while singing. First Love 0.73. */
    sungPitchMatch: 0.6,
    /** The last bar may end this far past the end of the recording (s) before it counts as off the end. */
    endSlackSec: 2,
    /**
     * The tab's span in the recording vs its own length from its tempo map. Only for full
     * transcriptions (Songsterr), whose tempo map is meant to be the record's.
     */
    lengthTolerance: 0.1,
    /**
     * The 'synced-approx' tier ("timing approximate") for an instrument part whose onset gate is
     * blind (distorted guitars give the onset detector almost no attacks). All of these must hold,
     * with the grid locked and the tab inside the recording and its span gate passing. Evidence
     * (milestone 2b, docs/song-pipeline.md): on Wicked Game, Nirvana and Aerials (known synced) —
     * Nirvana's on a cover and Wicked Game's on another recording (see the notes at the top); the
     * only known-right positive is now Aerials (on the band's own upload since 62b4482: kick/snare
     * z 15.56).
     */
    approx: {
      /**
       * The transcription's drum part on the drums stem: share within 60 ms at the placement over
       * the better of the same placement time-scaled ×0.98 / ×1.02. Known songs 1.82–1.98; the
       * same ratio for deliberately mis-scaled placements (×0.92–×1.08) at most 1.165.
       */
      drumTempoRatioMin: 1.5,
      /**
       * Grid v2 (replaces drumTempoRatioMin in the rule; the drum ratio stays in reports): the drum
       * part's kick and snare share at the placement over the same placement ×0.98 / ×1.02.
       * Controls on 14 songs: right tempo with a kick pattern 1.74–3.28 (House of the Rising Sun
       * 1.36, the one right-looking tempo below it); every time-scaled copy of a placement at ≥ 1.5 is ≤ 0.83; every
       * song's tab on another song's recording 0.87–1.04. The all-onsets ratio was blind on dense
       * kits (Everlong 1.03 at the placement, 0.95–1.03 at every wrong one).
       */
      kickTempoMin: 1.5,
      /**
       * The tab's pitched notes per beat against the harmonic stems' chroma: the placement must be
       * the best of every shift that keeps the tab inside the recording, by more than this
       * percentile of the song's own null (the same margin for bar-shuffled tabs). A-priori rule;
       * the known songs' margins sit 2.8–9.8× above their p99.
       */
      pitchNullShuffles: 300,
      pitchNullPercentile: 99,
      /**
       * Kick notes on the drums stem's low band, snare notes on its mid band: the placement against
       * it shifted ±1 beat (a one-beat error swaps downbeat and backbeat), paired McNemar z on the
       * same notes. A-priori one-sided p ≈ 0.001; Aerials (the one known-right song) z 15.56; the
     * 10.1 once quoted was Wicked Game on a recording that isn't Isaak's, the 5.1 Nirvana's cover. Can't confirm a quiet, brushed acoustic kit: the
     * MTV Unplugged Nirvana is at z 2.03 with attacks, tempo and pitch all fine (a limitation,
     * not tuned).
       */
      kickSnareZMin: 3,
    },
  },
  stems: {
    /**
     * Sum of Demucs' six stems vs the original. Warn above residualWarnDb, fail above residualFailDb.
     * Measured: −20.5 to −25.7 dB on five songs, First Love −14.8 (stems fine in use). The mixer's
     * "other" is the original minus the four named stems, so the full mix is exact whatever this is:
     * it measures how cleanly Demucs separated, not whether the mixer works.
     */
    residualWarnDb: -15,
    residualFailDb: -8,
    /** The stems must line up with the original exactly (samples). */
    maxLagSamples: 0,
  },
} as const;

export type Thresholds = typeof THRESHOLDS;
