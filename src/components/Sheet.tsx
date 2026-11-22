import { memo, useState } from 'react';
import { governing, type Spot } from '../lib/lyricSeek';
import { layoutPair, type ChordAt, type Line, type Section } from '../lib/sheet';
import type { Shape } from '../lib/voicings';
import ChordDiagram from './ChordDiagram';
import TabView from './TabView';
import { useClickNotDrag } from './clicks';

interface Props {
  sections: Section[];
  display: (chord: string) => string;
  shapeFor: (displayed: string) => Shape | undefined;
  activeId: number | null;
  /** True while playing; otherwise activeId is just where playback will start. */
  live: boolean;
  onChord: (c: ChordAt, displayed: string) => void;
  tuning: number[];
  lefty: boolean;
  tabBpm: number;
  playingTab: number | null;
  onTabPlay: (index: number | null) => void;
  onTabEnd: (index: number) => void;
  /** Extra class per section (the focus layout marks past / now / soon). */
  rowClass?: (index: number) => string;
  /** Where each line sits among the chords (for clicks on its words). */
  spots?: Map<Line, Spot>;
  /** A click on the words: go to the chord governing them (`gov`), or place the line if it has none. */
  onLyric?: (gov: number | null, line: Line) => void;
  /** A click on a section's heading: go to its first chord. */
  onSection?: (section: Section) => void;
}

/** A piece of words with its letters in their own span (the hover underline skips the spaces around them). */
function letters(text: string) {
  const m = /^(\s*)(.*?)(\s*)$/s.exec(text)!;
  if (!m[2]) return text || ' ';
  return (
    <>
      {m[1]}
      <span className="tl">{m[2]}</span>
      {m[3]}
    </>
  );
}

/** The song itself: sections, chords sitting on the right syllables, and tabs. */
function Sheet(props: Props) {
  const { sections, display, activeId, onChord } = props;
  const [hover, setHover] = useState<{ name: string; x: number; y: number } | null>(null);
  const click = useClickNotDrag();
  const { onLyric, onSection, spots } = props;
  let tabIndex = 0;

  const chordBtn = (c: ChordAt, extra = '') => {
    const name = display(c.chord);
    return (
      <button
        type="button"
        className={`ch ${extra} ${activeId === c.id ? (props.live ? 'active' : 'cued') : ''}`}
        data-chord-id={c.id}
        onClick={() => onChord(c, name)}
        onMouseEnter={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover({ name, x: r.left + r.width / 2, y: r.top });
        }}
        onMouseLeave={() => setHover(null)}
      >
        {name}
      </button>
    );
  };

  return (
    <div className={`sheet ${onLyric ? 'goes' : ''}`} onPointerDown={click.onPointerDown}>
      {sections.map((s, si) => (
        <section key={si} className={`sec ${props.rowClass?.(si) ?? ''}`}>
          {s.label &&
            (onSection ? (
              <button type="button" className="sec-label sec-go" onClick={() => onSection(s)}>
                {s.label}
              </button>
            ) : (
              <div className="sec-label">{s.label}</div>
            ))}
          {s.lines.map((l, li) => {
            if (l.kind === 'blank') return <div key={li} className="gap" />;
            if (l.kind === 'lyric')
              return (
                <p key={li} className="line lyric" onClick={onLyric && ((e) => click.isClick(e) && onLyric(null, l))}>
                  {l.text}
                </p>
              );
            if (l.kind === 'tab') {
              const idx = tabIndex++;
              return (
                <TabView
                  key={li}
                  lines={l.lines}
                  tuning={props.tuning}
                  bpm={props.tabBpm}
                  playing={props.playingTab === idx}
                  onToggle={(on) => props.onTabPlay(on ? idx : null)}
                  onEnd={() => props.onTabEnd(idx)}
                />
              );
            }
            if (l.kind === 'chords') {
              let prev = 0;
              return (
                <div key={li} className="line chord-row">
                  {l.chords.map((c, ci) => {
                    // Never run two chords together: at least a space between neighbours.
                    const gap = Math.min(10, Math.max(ci ? 1 : 0, c.col - prev));
                    prev = c.col + c.chord.length;
                    return (
                      <span key={c.id} style={{ marginLeft: `${gap * 0.45}ch` }}>
                        {chordBtn(c, 'solo')}
                      </span>
                    );
                  })}
                  {l.repeat > 1 && <span className="repeat">×{l.repeat}</span>}
                  {l.note && !/^x?\d+x?$/i.test(l.note.replace(/[()]/g, '')) && <span className="note">{l.note}</span>}
                </div>
              );
            }
            const words = layoutPair(l.lyric, l.chords);
            // Each word goes to the chord it's sung over (or the one before it).
            const gov = governing(words.flat(), spots?.get(l));
            let k = 0;
            return (
              <div key={li} className="line pair">
                {words.map((w, wi) => (
                  <span key={wi} className="w">
                    {w.map((p, pi) => {
                      const g = gov[k++];
                      return (
                        <span key={pi} className={`p ${p.chord ? 'has' : ''}`}>
                          <span className="c">{p.chord ? chordBtn(p.chord) : ' '}</span>
                          <span className="t" onClick={onLyric && p.text.trim() ? (e) => click.isClick(e) && onLyric(g, l) : undefined}>
                            {onLyric ? letters(p.text) : p.text || ' '}
                          </span>
                        </span>
                      );
                    })}
                  </span>
                ))}
              </div>
            );
          })}
        </section>
      ))}
      {hover && (
        <div className="hover-card" style={{ left: hover.x, top: hover.y }} role="tooltip">
          <div className="hover-name">{hover.name}</div>
          <ChordDiagram name={hover.name} shape={props.shapeFor(hover.name)} lefty={props.lefty} />
        </div>
      )}
    </div>
  );
}

export default memo(Sheet);
