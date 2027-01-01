import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { governing, type Spot } from '../lib/lyricSeek';
import { layoutPair, REST, type ChordAt, type Line, type Section } from '../lib/sheet';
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
  /** The line being sung (src/lib/sheet.ts sungAt): its words light up. */
  sung?: Line | null;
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
  const [hover, setHover] = useState<{ name: string; at: DOMRect } | null>(null);
  // The card is placed once: when the sheet moves under a resting mouse, it goes.
  useEffect(() => {
    if (!hover) return;
    const gone = () => setHover(null);
    window.addEventListener('scroll', gone, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', gone, { capture: true });
  }, [hover]);
  const click = useClickNotDrag();
  const { onLyric, onSection, spots } = props;
  let tabIndex = 0;
  let first = true;

  const chordBtn = (c: ChordAt, extra = '') => {
    const name = display(c.chord);
    // One Tab stop for all the chords, the one the song is on: ← → go through them (a sheet has a hundred and more).
    const stop = activeId === null ? first : activeId === c.id;
    first = false;
    return (
      <button
        type="button"
        className={`ch ${extra} ${c.chord === REST ? 'rest' : ''} ${c.unsure ? 'unsure' : ''} ${activeId === c.id ? (props.live ? 'active' : 'cued') : ''}`}
        aria-label={c.chord === REST ? 'no chord' : undefined}
        data-chord-id={c.id}
        tabIndex={stop ? 0 : -1}
        onClick={() => onChord(c, name)}
        // A mouse resting on it, not a finger: a tap goes to the chord, and nothing would take the card away again.
        onPointerEnter={(e) => e.pointerType !== 'touch' && c.chord !== REST && setHover({ name, at: e.currentTarget.getBoundingClientRect() })}
        onPointerLeave={() => setHover(null)}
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
                <p key={li} className={`line lyric ${l === props.sung ? 'sung' : ''}`} onClick={onLyric && ((e) => click.isClick(e) && onLyric(null, l))}>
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
            if (l.kind === 'chords' && l.bars) {
              // In bars, four to a line (two where a phone hasn't the room for four with changes inside them, or for their longest name).
              const ends = [...l.bars.slice(1), l.chords.length];
              const full = l.bars.some((from, b) => ends[b] - from > 1);
              const longest = Math.max(...l.chords.map((c) => display(c.chord).length));
              return (
                <div key={li} className={`line bars ${full ? 'full' : ''}`} style={{ ['--name' as string]: longest }}>
                  {l.bars.map((from, b) => (
                    <span key={from} className="bar">
                      {l.chords.slice(from, ends[b]).map((c) => (
                        <Fragment key={c.id}>{chordBtn(c, 'solo')}</Fragment>
                      ))}
                    </span>
                  ))}
                  {l.repeat > 1 && <span className="repeat">×{l.repeat}</span>}
                </div>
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
              <div key={li} className={`line pair ${l === props.sung ? 'sung' : ''}`}>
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
      {hover && createPortal(<HoverCard at={hover.at} name={hover.name} shape={props.shapeFor(hover.name)} lefty={props.lefty} />, document.body)}
    </div>
  );
}

/**
 * The diagram over a chord the mouse rests on. Drawn on the page itself, so the sheet's window never
 * cuts it, and kept whole inside the screen: above the chord, or under it when there's no room above.
 */
function HoverCard({ at, name, shape, lefty }: { at: DOMRect; name: string; shape: Shape | undefined; lefty: boolean }) {
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = card.current!;
    const above = at.top - h - 10;
    setPos({
      left: Math.max(8, Math.min(at.left + at.width / 2 - w / 2, innerWidth - w - 8)),
      top: above >= 8 ? above : Math.min(at.bottom + 10, innerHeight - h - 8),
    });
  }, [at, name]);
  return (
    <div ref={card} className="hover-card" style={pos ?? { left: 0, top: 0, visibility: 'hidden' }} role="tooltip">
      <div className="hover-name">{name}</div>
      <ChordDiagram name={name} shape={shape} lefty={lefty} />
    </div>
  );
}

export default memo(Sheet);
