/** The song pages' settings and their defaults (kept per song, src/lib/storage.ts songPrefs). */

export interface Prefs {
  transpose: number;
  capo: number | null;
  font: number;
  simplify: boolean;
  lefty: boolean;
  bpm: number | null;
  beatsPerChord: number | null;
  pattern: number;
  strum: boolean;
  drums: boolean;
  click: boolean;
  loop: boolean;
  /** Four clicks before the synth starts (off: Play starts it at once). */
  countIn: boolean;
  /** What plays: the real recording (when found) or the built-in synth band. */
  sound: 'recording' | 'synth';
  /** Play the sheet's synth guitar over the recording's stems (muting the original guitar stem). */
  synthGuitar: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  transpose: 0,
  capo: null,
  font: 1,
  simplify: false,
  lefty: false,
  bpm: null,
  beatsPerChord: null,
  pattern: 0,
  strum: true,
  drums: false,
  click: true,
  loop: false,
  countIn: false,
  sound: 'recording',
  synthGuitar: false,
};


export interface ScorePrefs {
  bpm: number | null;
  click: boolean;
  sound: 'recording' | 'synth';
  /** The song's chord names above the tab. */
  chords: boolean;
  /** The song's words, a line at a time, beside the tab. */
  lyrics: boolean;
  /** Four clicks before the synth starts (off: Play starts it at once). */
  countIn: boolean;
  /** Play the tab's synth guitar over the recording's stems (muting the matched stem). */
  synthGuitar: boolean;
}


/** A tab page's settings before any are changed: the synth starts at once (no count-in). */
export const SCORE_DEFAULTS: ScorePrefs = { bpm: null, click: false, sound: 'recording', chords: true, lyrics: true, countIn: false, synthGuitar: false };

