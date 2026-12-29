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
