/** UG link helpers: pure (no React, no fetch) so the server and the Worker can share them. */
export function isUgUrl(s: string): boolean {
  try {
    const u = new URL(s.trim());
    return /(^|\.)ultimate-guitar\.com$/.test(u.hostname) && u.pathname.startsWith('/tab/');
  } catch {
    return false;
  }
}

/** UG sometimes links via www.ultimate-guitar.com/tab/...; the data lives on tabs.ultimate-guitar.com. */
export function normalizeUgUrl(s: string): string {
  const u = new URL(s.trim());
  u.hostname = 'tabs.ultimate-guitar.com';
  u.protocol = 'https:';
  u.search = '';
  u.hash = '';
  return u.toString();
}

const PAGE = /\/tab\/([^/?#]+)\/([^/?#]+?)-(guitar-pro|[a-z]+)-\d+(?:[?#]|$)/;

/** The song's name as its link spells it (".../tab/oasis/wonderwall-chords-39144": Oasis, Wonderwall). */
export function nameInUrl(url: string): { artist: string; title: string } | null {
  const m = PAGE.exec(url);
  if (!m) return null;
  const said = (slug: string) => slug.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  return { artist: said(m[1]), title: said(m[2]) };
}

/** What the page is, by the link's own word: chords, tabs, bass, ukulele… */
export const kindInUrl = (url: string): string => PAGE.exec(url)?.[3] ?? 'tabs';
