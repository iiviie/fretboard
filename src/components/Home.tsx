import { useRef, useState, type FormEvent } from 'react';
import { useWholeRows } from './layout';
import { LEARNING } from '../data/library';
import { destinationFor } from '../lib/routes';
import { getRecent } from '../lib/storage';

export default function Home() {
  const [q, setQ] = useState('');
  const learningHrefs = new Set(LEARNING.flatMap((s) => s.views.map((v) => v.href)));
  const recent = getRecent()
    .filter((r) => !learningHrefs.has(r.href))
    .slice(0, 5);
  const rows = useRef<HTMLDivElement>(null);
  useWholeRows(rows, recent.map((r) => r.href).join());

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const to = destinationFor(q);
    if (to) location.hash = to;
  };

  return (
    <div className="page home">
      <form className="home-search" onSubmit={submit} role="search">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="search a song…" aria-label="Search a song" spellCheck={false} />
        <span className="home-hint">enter ↵</span>
      </form>

      <section className="list">
        <h2 className="label">learning</h2>
        {LEARNING.map((s) => (
          <div key={s.title} className="row">
            <a className="row-main" href={s.views[0].href}>
              <span className="row-title">{s.title}</span>
              <span className="row-sub">{s.artist}</span>
            </a>
            <span className="row-views">
              {s.views.map((v) => (
                <a key={v.label} href={v.href}>
                  {v.label}
                </a>
              ))}
            </span>
          </div>
        ))}
      </section>

      {recent.length > 0 && (
        <section className="list recent">
          <h2 className="label">recent</h2>
          {/* One screen: rows that don't fit scroll here, under a soft fade, never the page. */}
          <div className="recent-rows" ref={rows}>
            {recent.map((r) => (
              <div key={r.href} className="row">
                <a className="row-main" href={r.href}>
                  <span className="row-title">{r.title}</span>
                  <span className="row-sub">{r.artist}</span>
                </a>
                <span className="row-views">
                  <a href={r.href}>{r.type.toLowerCase()}</a>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <footer className="keys">
        <span>
          <kbd>⌘K</kbd> search
        </span>
        <span>
          <kbd>space</kbd> play
        </span>
        <span>
          <kbd>[</kbd> <kbd>]</kbd> transpose
        </span>
      </footer>
    </div>
  );
}
