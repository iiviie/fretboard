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
  const controls = [...document.querySelectorAll('.rail .srow-control')].filter(vis).map((e) => e.getBoundingClientRect());
  const labels = [...document.querySelectorAll('.srow-label')].filter(vis) as HTMLElement[];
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
    controlRightEdges: new Set(controls.map((r) => Math.round(r.right))).size,
    wrappedLabels: labels.filter((l) => l.getClientRects().length > 1 || l.offsetHeight > 22 || l.scrollWidth > l.clientWidth + 1).length,
  };
}

(window as unknown as { __grade: typeof grade }).__grade = grade;
