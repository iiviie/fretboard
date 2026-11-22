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
