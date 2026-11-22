/**
 * Development-only layout grader: window.__grade() measures how busy the song
 * screen is, how far the eye has to travel, and whether anything is cut off,
 * overlapping or scrolling the page. Not part of the production build.
 */
function vis(e: Element) {
  const r = e.getBoundingClientRect();
  if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false;
  let n: Element | null = e;
  while (n && n !== document.body) {
    const cs = getComputedStyle(n);
    if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) < 0.15) return false;
    n = n.parentElement;
  }
  return true;
}

const center = (e: Element | null | undefined) => {
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2] as const;
};
const dist = (p: readonly number[] | null, q: readonly number[] | null) => (p && q ? Math.round(Math.hypot(p[0] - q[0], p[1] - q[1])) : null);
const meets = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

/** The visible box of an element: clipped by every scrolling / clipping ancestor and the window. */
function clipBox(e: Element) {
  let top = 0;
  let bottom = innerHeight;
  for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (/(auto|scroll|hidden)/.test(cs.overflowY)) {
      const r = n.getBoundingClientRect();
      top = Math.max(top, r.top);
      bottom = Math.min(bottom, r.bottom);
    }
  }
  return { top, bottom };
}

/** How many distinct values (within 1.5px of each other) there are. */
function clusters(xs: number[]) {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return v.filter((x, i) => i === 0 || x - v[i - 1] > 1.5).length;
}

/** Lines of text an element's own text takes. */
function lines(e: Element) {
  const r = document.createRange();
  r.selectNodeContents(e);
  // Boxes of one line can sit a few pixels apart (a smaller aside, a kbd): a new line starts lower than that.
  const tops = [...r.getClientRects()].filter((q) => q.width > 0).map((q) => q.top).sort((a, b) => a - b);
  return tops.filter((t, i) => i === 0 || t - tops[i - 1] > 8).length;
}

/** Rightmost inked pixel of a control: its visible text, a switch's track, a stepper's arrow glyph. */
function inkRight(e: Element) {
  let right = -Infinity;
  const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent!.trim() || !vis(n.parentElement!)) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    for (const q of r.getClientRects()) if (q.width > 0) right = Math.max(right, q.right);
  }
  for (const sw of e.querySelectorAll('.switch')) {
    const b = sw.getBoundingClientRect();
    const t = getComputedStyle(sw, '::before');
    right = Math.max(right, b.left + parseFloat(t.left) + parseFloat(t.width));
  }
  // A chevron's drawn stroke ends ~1.2px inside its 9px box.
  for (const c of e.querySelectorAll('.chev')) right = Math.max(right, c.getBoundingClientRect().right - 1.2);
  return right;
}

export function grade() {
  const items = [...document.querySelectorAll('body *')].filter(
    (e) => !e.closest('svg') && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()) && vis(e),
  );
  const diagrams = [...document.querySelectorAll('svg.diagram')].filter(vis);
  const active = document.querySelector('.ch.active, .ch.cued');
  const name = active?.textContent;
  const lyrics = (e: Element) => e.closest('.sheet, .focus-lines');
  const outside = items.filter((e) => !lyrics(e));
  const lefts = new Set(items.map((e) => Math.round(e.getBoundingClientRect().left / 6)));
  let covered = 0;
  let total = 0;
  const boxes = [...items, ...diagrams, ...document.querySelectorAll('.player')].map((e) => e.getBoundingClientRect());
  for (let x = 4; x < innerWidth; x += 16)
    for (let y = 4; y < innerHeight; y += 16) {
      total++;
      if (boxes.some((r) => x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 6 && y <= r.bottom + 6)) covered++;
    }

  // Diagrams cut part-way by the window or the box they scroll in.
  const cut = [...document.querySelectorAll('svg.diagram')].filter((d) => {
    if (!vis(d)) return false;
    const r = d.getBoundingClientRect();
    const c = clipBox(d);
    return (r.top < c.top - 1 && r.bottom > c.top + 1) || (r.bottom > c.bottom + 1 && r.top < c.bottom - 1);
  }).length;
  const player = document.querySelector('.player')?.getBoundingClientRect();
  const rails = [...document.querySelectorAll('.rail')];
  const centre = document.querySelector('.center')?.getBoundingClientRect();
  // The right edge of what a row's control shows (text, a switch's track), not of its box: the
  // text controls are padded past it so their focus rings have room.
  // Grouped by column (the adjust panel sets its groups in two columns): each column should have one.
  const columns = new Map<number, number[]>();
  for (const c of [...document.querySelectorAll('.rail .srow-control, .setup-panel .srow-control')].filter(vis)) {
    const x = Math.round(c.closest('.sgroup')?.getBoundingClientRect().left ?? 0);
    columns.set(x, [...(columns.get(x) ?? []), inkRight(c)]);
  }
  // Row names, and every one-line text the rails and setups carry (links and their asides, the facts and status lines).
  const labels = [...document.querySelectorAll('.srow-label, .setup-links > *, .setup-links .link, .facts, .row-note, .st-line, .list-foot > *')].filter(vis) as HTMLElement[];
  const mainDiagram = document.querySelector('.rail-right .nn.now svg, .focus-chord.now svg, .shape.on svg, .shape.cued svg');

  return {
    textItems: items.length,
    outsideLyrics: outside.length,
    diagrams: diagrams.length,
    chordNameRepeats: outside.filter((e) => e.textContent!.trim() === name).length,
    leftEdges: lefts.size,
    eyeToDiagram: dist(center(active), center(mainDiagram ?? diagrams[0])),
    eyeToStrum: dist(center(active), center(document.querySelector('.strum-row'))),
    emptySpacePct: Math.round(100 - (100 * covered) / total),
    pageScroll: document.documentElement.scrollHeight - innerHeight,
    railOverflow: rails.map((r) => r.scrollHeight - r.clientHeight),
    cutDiagrams: cut,
    // Text the player sits on top of (outside the player and the faded scroll windows' edges).
    underPlayer: player
      ? items.filter((e) => {
          if (e.closest('.player')) return false;
          const r = e.getBoundingClientRect();
          const c = clipBox(e);
          const seen = new DOMRect(r.left, Math.max(r.top, c.top), r.width, Math.min(r.bottom, c.bottom) - Math.max(r.top, c.top));
          return seen.height > 1 && meets(seen, player);
        }).length
      : 0,
    railsOverlapCentre: centre ? rails.filter((r) => vis(r) && meets(r.getBoundingClientRect(), centre)).length : 0,
    // The player dock, whole, inside the window (it must never be pushed off by a panel).
    playerInside: player ? player.top >= 0 && player.bottom <= innerHeight && player.left >= 0 && player.right <= innerWidth : null,
    playerTop: player ? Math.round(player.top) : null,
    // Rails or panels whose last row (the setup's links) can't be seen without scrolling them.
    linksHidden: [...document.querySelectorAll('.setup-links')].filter((l) => {
      const r = l.getBoundingClientRect();
      const c = clipBox(l);
      return r.height > 0 && (r.bottom > c.bottom + 1 || r.top < c.top - 1);
    }).length,
    // How many different right edges the values end on, in the column that has the most (1 is aligned).
    controlRightEdges: Math.max(0, ...[...columns.values()].map(clusters)),
    // A name on more than one line, or cut.
    wrappedLabels: labels.filter((l) => lines(l) > 1 || l.scrollWidth > l.clientWidth + 1).length,
  };
}

/**
 * window.__contrast(): every visible piece of text with its contrast ratio against what's
 * behind it (its colour, faded by its own and its ancestors' opacity, over the nearest solid
 * background), lowest first. WCAG asks 4.5 for small text.
 */
export function contrast() {
  type C = { r: number; g: number; b: number; a: number };
  const parse = (c: string): C | null => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = ({ r, g, b }: C) => {
    const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const behind = (e: Element | null): C => {
    for (let n = e; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    return parse(getComputedStyle(document.body).backgroundColor)!;
  };
  const out: { text: string; cls: string; ratio: number }[] = [];
  for (const e of document.querySelectorAll('body *')) {
    if (e.closest('.hint-card, .tn, .ev') || ![...e.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim())) continue;
    const r = e.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    let op = 1;
    let hidden = false;
    for (let n: Element | null = e; n && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      op *= parseFloat(cs.opacity);
      if (cs.visibility === 'hidden' || cs.display === 'none') hidden = true;
    }
    if (hidden || op < 0.15) continue;
    const cs = getComputedStyle(e);
    const fg = parse(e instanceof SVGElement ? cs.fill : cs.color);
    if (!fg) continue;
    const bg = behind(e.closest('svg')?.parentElement ?? e);
    const a = fg.a * op;
    const seen = { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
    const [l1, l2] = [lum(seen), lum(bg)];
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    out.push({ text: e.textContent!.trim().slice(0, 24), cls: String((e as HTMLElement).className?.toString?.() ?? ''), ratio: Math.round(ratio * 100) / 100 });
  }
  return out.sort((a, b) => a.ratio - b.ratio);
}

(window as unknown as { __grade: typeof grade; __contrast: typeof contrast }).__grade = grade;
(window as unknown as { __contrast: typeof contrast }).__contrast = contrast;
