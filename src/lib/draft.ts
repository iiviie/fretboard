/**
 * A tab typed or pasted on the page that adds one, before it is opened: a reload finds it again. Kept by
 * the browser for this window only, and let go once the tab is added.
 */
export interface Draft {
  text: string;
  title: string;
  artist: string;
}

const KEY = 'fretboard:draft';

/** `page`: the address it was typed at (a page for another song starts empty). */
export function draftFor(page: string): Draft | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    return d?.page === page && [d.text, d.title, d.artist].every((x) => typeof x === 'string') ? { text: d.text, title: d.title, artist: d.artist } : null;
  } catch {
    return null;
  }
}

export function keepDraft(page: string, d: Draft | null) {
  try {
    if (d?.text.trim()) sessionStorage.setItem(KEY, JSON.stringify({ page, ...d }));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* no storage, or no room in it: it is there until a reload, as before */
  }
}
