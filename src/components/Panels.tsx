import { useMemo } from 'react';
import { diatonicChords, keyName, OPEN_FRIENDLY, parseChord, pcName, prefersFlats, romanNumeral, scale, transposeKey, type Key } from '../lib/music';
import type { StrumPattern } from '../lib/song';
import type { Shape } from '../lib/voicings';
import ChordDiagram from './ChordDiagram';

/* ---------- Chords ---------- */

export function ChordsPanel({
  chords,
  shapeFor,
  variant,
  onCycle,
  onPlay,
  lefty,
  activeChord,
}: {
  chords: string[];
  shapeFor: (c: string) => Shape | undefined;
  variant: Record<string, number>;
  onCycle: (c: string) => void;
  onPlay: (c: string) => void;
  lefty: boolean;
  activeChord: string | null;
}) {
  if (!chords.length) return <p className="muted">This tab has no chords.</p>;
  return (
    <div className="chord-grid">
      {chords.map((c) => (
        <div key={c} className={`chord-cell ${activeChord === c ? 'active' : ''}`}>
          <button className="chord-cell-btn" onClick={() => onPlay(c)} title={`Play ${c}`}>
            <span className="chord-cell-name">{c}</span>
            <ChordDiagram name={c} shape={shapeFor(c)} lefty={lefty} />
          </button>
          <button className="link-btn tiny" onClick={() => onCycle(c)} title="Show another way to play it">
            Shape {(variant[c] ?? 0) + 1} ↻
          </button>
        </div>
      ))}
    </div>
  );
}

/* ---------- Strumming ---------- */

const ARROW: Record<string, string> = { D: '↓', U: '↑', d: '⤓', u: '⤒', '-': '' };

export function countLabels(slots: number, division: number): string[] {
  const perBeat = Math.max(1, division / 4);
  const sub = perBeat === 4 ? ['', 'e', '&', 'a'] : perBeat === 2 ? ['', '&'] : [''];
  return Array.from({ length: slots }, (_, i) => (i % perBeat === 0 ? String(Math.floor(i / perBeat) + 1) : sub[i % perBeat]));
}

export function StrumPanel({
  patterns,
  selected,
  onSelect,
  activeSlot,
  fromSong,
}: {
  patterns: StrumPattern[];
  selected: number;
  onSelect: (i: number) => void;
  activeSlot: number | null;
  fromSong: number;
}) {
  const p = patterns[selected];
  const labels = countLabels(p.strokes.length, p.division);
  return (
    <div className="strum">
      <div className="strum-pattern" style={{ gridTemplateColumns: `repeat(${p.strokes.length}, minmax(0, 1fr))` }}>
        {p.strokes.map((s, i) => (
          <div key={i} className={`slot ${s === '-' ? 'rest' : ''} ${s === 'D' || s === 'd' ? 'down' : ''} ${activeSlot === i ? 'on' : ''}`}>
            <span className="arrow">{ARROW[s] || '·'}</span>
            <span className="count">{labels[i]}</span>
          </div>
        ))}
      </div>
      <p className="muted small-text">
        Keep your hand moving down and up on every {p.division === 16 ? 'sixteenth' : 'eighth'}. Only hit the strings on the arrows.
        {p.strokes.some((s) => s === 'd' || s === 'u') && ' ⤓ is a muted “chuck”.'}
      </p>
      <label className="field">
        <span>Pattern</span>
        <select value={selected} onChange={(e) => onSelect(Number(e.target.value))}>
          {patterns.map((pt, i) => (
            <option key={i} value={i}>
              {i < fromSong ? `★ ${pt.name}` : pt.name}
            </option>
          ))}
        </select>
      </label>
      {fromSong === 0 && <p className="muted small-text">This song has no strumming info, so pick a common pattern that fits.</p>}
    </div>
  );
}

/* ---------- Theory ---------- */

export function TheoryPanel({
  writtenKey,
  shift,
  capo,
  chords,
  capoOptions,
  onCapo,
}: {
  writtenKey: Key | null;
  shift: number; // shapes shown = written + shift
  capo: number;
  chords: string[]; // displayed (shape) names
  capoOptions: { capo: number; shapes: string[]; easy: number }[];
  onCapo: (capo: number) => void;
}) {
  const shapeKey = writtenKey ? transposeKey(writtenKey, shift) : null;
  const sounding = shapeKey ? transposeKey(shapeKey, capo) : null;
  const inKey = useMemo(() => (shapeKey ? diatonicChords(shapeKey) : []), [shapeKey]);
  const used = new Set(chords.map((c) => rootQuality(c)));
  const easyNow = chords.filter((c) => OPEN_FRIENDLY.has(c)).length;

  if (!shapeKey || !sounding) return <p className="muted">Not enough chords to work out the key.</p>;

  return (
    <div className="theory">
      <div className="key-row">
        <div className="key-big">{keyName(sounding)}</div>
        <div>
          <div className="key-label">{sounding.minor ? 'Minor key' : 'Major key'}</div>
          {capo > 0 && <div className="muted small-text">Shapes in {keyName(shapeKey)}, capo {capo}</div>}
        </div>
      </div>

      <h4>Scale</h4>
      <div className="notes">
        {scale(sounding).map((pc, i) => (
          <span key={i} className={`note-pill ${i === 0 ? 'tonic' : ''}`}>
            {pcName(pc, prefersFlats(sounding))}
          </span>
        ))}
      </div>

      <h4>Chords in this key</h4>
      <div className="degrees">
        {inKey.map((c, i) => (
          <div key={c} className={`degree ${used.has(rootQuality(c)) ? 'used' : ''}`} title={used.has(rootQuality(c)) ? 'Used in this song' : ''}>
            <span className="roman">{romanNumeral(c, shapeKey)}</span>
            <span className="deg-chord">{c}</span>
            <span className="deg-n">{i + 1}</span>
          </div>
        ))}
      </div>

      {chords.length > 0 && (
        <>
      <h4>This song as numbers</h4>
      <div className="numerals">
        {chords.map((c) => (
          <span key={c} className="numeral">
            <b>{romanNumeral(c, shapeKey)}</b> {c}
          </span>
        ))}
      </div>
      <p className="muted small-text">Numbers stay the same in every key, so learning them lets you play the song anywhere.</p>

      <h4>Easier with a capo?</h4>
      <div className="capo-list">
        {capoOptions.slice(0, 4).map((o) => (
          <button key={o.capo} className={`capo-opt ${o.capo === capo ? 'on' : ''}`} onClick={() => onCapo(o.capo)}>
            <span className="capo-n">{o.capo ? `Capo ${o.capo}` : 'No capo'}</span>
            <span className="capo-shapes">{o.shapes.join(' ')}</span>
            <span className="capo-easy">{Math.round(o.easy * 100)}% open chords</span>
          </button>
        ))}
      </div>
      <p className="muted small-text">
        Right now {easyNow} of {chords.length} chords are open shapes. A capo keeps the song in the same key and changes only the shapes you play.
      </p>
        </>
      )}
    </div>
  );
}

function rootQuality(c: string) {
  const p = parseChord(c);
  if (!p) return c;
  const dim = p.intervals.includes(6) && p.intervals.includes(3);
  return `${p.root}${dim ? 'dim' : p.minor ? 'm' : ''}`;
}
