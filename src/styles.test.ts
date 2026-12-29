import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The stylesheet's rules: the @media they are in ('' for none), their selectors, and what they set. */
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules: { media: string; selectors: string[]; sets: string }[] = [];
for (let at = 0, media = ''; at < css.length; ) {
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', at);
  if (close < 0) break;
  if (open < 0 || close < open) {
    media = '';
    at = close + 1;
    continue;
  }
  const head = css.slice(at, open).trim();
  if (/^@(media|supports|container)/.test(head)) {
    media = head.replace(/\s+/g, ' ');
    at = open + 1;
  } else if (head.startsWith('@')) {
    // (@font-face, @keyframes: over it.)
    let depth = 1;
    for (at = open + 1; depth; at++) depth += css[at] === '{' ? 1 : css[at] === '}' ? -1 : 0;
  } else {
    rules.push({ media, selectors: head.split(/,(?![^(]*\))/).map((s) => s.trim()), sets: css.slice(open + 1, close) });
    at = close + 1;
  }
}
const TOUCH = '@media (hover: none), (pointer: coarse)';

describe('a row, to touch', () => {
  it('opens wherever it is tapped, but for the words in it that do something else', () => {
    const z = (selector: string) => rules.filter((r) => r.media === TOUCH && r.selectors.includes(selector)).map((r) => Number(/z-index:\s*(\d+)/.exec(r.sets)?.[1] ?? NaN)).find((n) => n > 0);
    expect(z('.row-main::after')).toBe(1);
    // Links to its views, and "rename" and "remove", which are buttons.
    for (const word of ['.row-views a', '.row-views button']) expect(z(word), word).toBe(2);
  });
});

describe('a phone’s player beside a recording that nothing follows', () => {
  const sets = (media: string, selector: string) => rules.filter((r) => r.media === media && r.selectors.includes(selector)).map((r) => r.sets.replace(/\s+/g, ' ')).join(' ');

  it('says what to do in the room there is, never over the time', () => {
    // The words' own box is what is measured, however much the mix's name leaves of the line.
    expect(sets('', '.compact:not(.side) .player-now:has(.hand-note)')).toMatch(/flex: 1 1 0;.*container-type: inline-size/);
    // "scroll along by hand" on one line is 151 px wide (20 letters of the 12.5 px mono face): under that, "by hand", or nothing.
    expect(sets('@container (max-width: 151px)', '.hand-do .long')).toContain('display: none');
    expect(sets('@container (max-width: 151px)', '.hand-do .brief')).toContain('display: inline');
    expect(sets('@container (max-width: 53px)', '.hand-do:not(.go)')).toContain('display: none');
  });
});

describe('chords by ear in bars', () => {
  it('four to a line, or two or one where a quarter or half of it is less than the longest name needs', () => {
    const bars = rules.filter((r) => r.media === '' && r.selectors.includes('.line.bars')).map((r) => r.sets).join(' ');
    // The room a name of so many letters takes, at the text size that is set, and the choice made by it.
    expect(bars).toMatch(/--need: calc\(var\(--name, 1\) \* 0\.61 \* 14\.5px \* var\(--fs\)/);
    expect(bars).toContain('repeat(auto-fill, minmax(max(var(--bar), min(49.9%, (var(--need) - 24.9%) * 999), min(100%, (var(--need) - 49.9%) * 999)), 1fr))');
  });

  it('a chord isn’t stretched beside a bar that takes two lines', () => {
    expect(rules.find((r) => r.selectors.includes('.bar'))?.sets).toContain('align-content: flex-start');
  });
});
