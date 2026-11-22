/**
 * Every number the song pipeline judges by, in one place. They are provisional: each says which
 * measured songs justify it (recon of 2026-11-22: Wicked Game and First Love / Late Spring, the
 * two polished songs; Aerials, The Man Who Sold the World, Never Too Late and Iss Tarah, which
 * today's system gets wrong in different ways). Change a number here, re-run `npm run song --
 * build <id>` (the measurements are cached), and every report is judged again.
 */
export const THRESHOLDS = {
  reference: {
    /**
     * Two reference lengths agree when within this fraction of each other. Same tolerance as the
     * recording gate, so a recording that agrees with the consensus agrees with its sources.
     */
    agree: 0.03,
  },
  recording: {
    /**
     * |recording − reference| / reference. Right recordings: Aerials 243.6 s vs ~244 s, Wicked Game,
     * First Love within 1–2%. Wrong ones: Never Too Late sped-up copy 195.5 s vs 207–212 s (−6%),
     * Iss Tarah remix 202 s vs 324 s (−38%).
     */
    durationTolerance: 0.03,
    /**
     * |librosa.estimate_tuning| in semitones. Right recordings 0.00–0.10 (Nirvana 0.10, Aerials
     * 0.06, the right Never Too Late copy 0.04); the sped-up Never Too Late copy 0.19.
     */
    tuningMaxAbs: 0.12,
    /** Whole-file RMS below this (dBFS) is silence or a broken download. Real masters sit around −10 to −20. */
    minRmsDb: -35,
    /** Share of samples at full scale (|x| ≥ 0.999). A loud master clips a little; a broken one a lot. */
    maxClipFraction: 0.01,
    /** Longest run of digital silence allowed inside the song (s): a gap this long is a broken file. */
    maxSilentRunSec: 10,
  },
  chords: {
    /**
     * Best-minus-second fit of the 12 transpositions. Right sheet + right recording: Wicked Game
     * 0.036, First Love 0.111, Aerials (+3) 0.108, Nirvana (−1) 0.087. Iss Tarah's remix 0.011.
     */
    scanMargin: 0.03,
    /**
     * fit − evenlySpread at the shift used. Polished songs 0.23–0.25; correct rock (Aerials +3,
     * Nirvana −1) 0.13–0.14; wrong key or recording ≤ 0.10 (Aerials at 0: 0.075, Nirvana at 0: 0.10,
     * the right Never Too Late copy at 0: 0.038, Iss Tarah 0.06).
     */
    fitOverEven: 0.12,
    /** How many chord changes are spot-checked (spread evenly over the song). */
    spotCount: 8,
    /**
     * Of the spot checks, how many must have the sheet's chord ranked first among the song's chords
     * right after the change. Good: Wicked Game 7, First Love 8, Aerials +3 7, Nirvana −1 8. Bad: ≤ 4
     * (Aerials at 0: 1, Nirvana at 0: 1, Iss Tarah 4, Never Too Late's right copy at 0: 4).
     */
    spotRankMin: 6,
    /**
     * Of the spot checks, how many must have the loudest bass pitch class (32–130 Hz) equal the
     * chord's bass. Good: 7, 8, 7, 7. Bad: 0–3 (the sped-up Never Too Late at +1 scored 6, so this
     * alone does not catch a wrong recording).
     */
    spotBassMin: 6,
    /** The aligner's tempo must be within this fraction of a simple ratio of the reference bpm. */
    tempoTolerance: 0.04,
    /** Ratios a beat tracker can lock onto (half / double time, 3:2 for shuffles and 6/8 feels). */
    tempoRatios: [1, 3 / 2, 2, 1 / 2, 2 / 3] as number[],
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
  },
  stems: {
    /** Sum of Demucs' six stems vs the original. The four split songs: about −24 to −30 dB. */
    residualMaxDb: -15,
    /** The stems must line up with the original exactly (samples). */
    maxLagSamples: 0,
  },
} as const;

export type Thresholds = typeof THRESHOLDS;
