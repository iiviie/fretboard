/**
 * Imported first by the CLI: server/audio.ts starts a background repair of old cache entries when
 * it loads (for the dev server). A pipeline run must not touch the cache that way.
 */
(globalThis as { __fretboardRepairedUrls?: boolean }).__fretboardRepairedUrls = true;
export {};
