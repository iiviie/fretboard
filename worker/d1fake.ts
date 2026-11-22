/**
 * A D1 stand-in over node:sqlite, for tests only: the same SQL (json_set, RETURNING, ?NNN) runs
 * against SQLite as it does on D1, with the migrations applied.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type { DatabaseSync as Db } from 'node:sqlite';

// Loaded at run time: this Vite doesn't know node:sqlite as a built-in module yet.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
type DatabaseSync = Db;

type Row = Record<string, unknown>;

class Stmt {
  args: unknown[] = [];
  constructor(
    private db: DatabaseSync,
    readonly sql: string,
  ) {}
  bind(...args: unknown[]) {
    const s = new Stmt(this.db, this.sql);
    s.args = args.map((a) => (a === undefined ? null : a));
    return s;
  }
  private plain(rows: unknown[]): Row[] {
    return rows.map((r) => ({ ...(r as Row) }));
  }
  async all<T = Row>() {
    return this.allSync<T>();
  }
  allSync<T = Row>() {
    const st = this.db.prepare(this.sql);
    if (/^\s*(select|with)\b/i.test(this.sql) || /\breturning\b/i.test(this.sql)) {
      return { results: this.plain(st.all(...(this.args as never[]))) as T[], success: true, meta: { changes: 0 } };
    }
    const r = st.run(...(this.args as never[]));
    return { results: [] as T[], success: true, meta: { changes: Number(r.changes) } };
  }
  async first<T = Row>(): Promise<T | null> {
    return (this.allSync<T>().results[0] as T) ?? null;
  }
  async run() {
    return this.allSync();
  }
}

export function fakeD1(): D1Database & { raw: DatabaseSync } {
  const db = new DatabaseSync(':memory:');
  const dir = join(import.meta.dirname, 'migrations');
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const d1 = {
    raw: db,
    prepare: (sql: string) => new Stmt(db, sql),
    async batch(stmts: Stmt[]) {
      db.exec('BEGIN');
      try {
        const out = stmts.map((s) => s.allSync());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return d1 as unknown as D1Database & { raw: DatabaseSync };
}
