import { memo, useState } from 'react';
import { layoutPair, type ChordAt, type Section } from '../lib/sheet';
import type { Shape } from '../lib/voicings';
import ChordDiagram from './ChordDiagram';
import TabView from './TabView';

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
}

/** The song itself: sections, chords sitting on the right syllables, and tabs. */
function Sheet(props: Props) {
  const { sections, display, activeId, onChord } = props;
  const [hover, setHover] = useState<{ name: string; x: number; y: number } | null>(null);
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
    <div className="sheet">
      {sections.map((s, si) => (
        <section key={si} className={`sec ${props.rowClass?.(si) ?? ''}`}>
          {s.label && <div className="sec-label">{s.label}</div>}
          {s.lines.map((l, li) => {
            if (l.kind === 'blank') return <div key={li} className="gap" />;
            if (l.kind === 'lyric') return <p key={li} className="line lyric">{l.text}</p>;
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
                  {l.chords.map((c) => {
                    const gap = Math.min(10, Math.max(0, c.col - prev));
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
            return (
              <div key={li} className="line pair">
                {words.map((w, wi) => (
                  <span key={wi} className="w">
                    {w.map((p, pi) => (
                      <span key={pi} className={`p ${p.chord ? 'has' : ''}`}>
                        <span className="c">{p.chord ? chordBtn(p.chord) : ' '}</span>
                        <span className="t">{p.text || ' '}</span>
                      </span>
                    ))}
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
