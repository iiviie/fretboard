/**
 * The sites that keep the tabs Fretboard links to, and what is said where one doesn't let it read
 * them. Shared by the server (which asks a site only while its setting says "on": server/sources.ts)
 * and the pages (which learn from /api/me which ones are off, so they never ask in vain).
 */
export type Site = 'ug' | 'songsterr' | 'flat';

export const SITES: readonly Site[] = ['ug', 'songsterr', 'flat'];

export const SITE_NAME: Record<Site, string> = { ug: 'Ultimate Guitar', songsterr: 'Songsterr', flat: 'flat.io' };

export const isSite = (v: unknown): v is Site => SITES.includes(v as Site);

/** The one sentence for a site that refuses. */
export const refusedWords = (site: Site): string => `${SITE_NAME[site]} doesn’t let Fretboard read its tabs.`;
