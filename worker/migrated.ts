/** Which migrations `wrangler d1 migrations list` says are still to be applied; null when it can't be told. Pure. */
export function pendingMigrations(said: string): string[] | null {
  if (/No migrations to apply/.test(said)) return [];
  const names = said.match(/\b\d{4}_\w+\.sql\b/g);
  return names && /to be applied/i.test(said) ? names : null;
}
