import { useState, type FormEvent } from 'react';
import { destinationFor, hrefFor } from '../App';
import { DEMO_SONGS } from '../data/demos';
import { keyName } from '../lib/music';
import { getRecent, getSaved, type SongRef } from '../lib/storage';
import { Guitar, Link, Search, Star } from './Icons';

const QUICK = ['Wonderwall', 'Wicked Game', 'Let It Be', 'Riptide', 'Hotel California', 'Perfect', 'Creep', 'Wish You Were Here'];

const ROADMAP = [
  { t: 'Stem splitting', d: 'Mute the vocals or the guitar and play along with the rest of the band.' },
  { t: 'Chords from audio', d: 'Detect chords, key and BPM straight from a recording.' },
  { t: 'Strumming from audio', d: 'Work out the rhythm by listening to the track.' },
  { t: 'Synced lyrics', d: 'Chords that light up in time with the original song.' },
];

export default function Home() {
  const [q, setQ] = useState('');
  const recent = getRecent();
  const saved = getSaved();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const to = destinationFor(q);
    if (to) location.hash = to;
  };

  return (
    <div className="home">
      <section className="hero">
        <h1>
          Chords and tabs, <span className="hl">without the clutter.</span>
        </h1>
        <p className="lede">Search any song, then transpose it, see every chord shape, learn the strumming and play along with a backing band. No ads and no sign-up.</p>
        <form className="hero-search" onSubmit={submit} role="search">
          <Search size={20} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a song or artist…" aria-label="Search a song or artist" />
          <button className="btn primary" type="submit">
            Search
          </button>
        </form>
        <p className="hint">
          <Link size={14} /> Or paste an Ultimate Guitar link and it opens here, cleaned up.
        </p>
        <div className="chips">
          {QUICK.map((s) => (
            <a key={s} className="chip" href={hrefFor.search(s)}>
              {s}
            </a>
          ))}
        </div>
      </section>

      {saved.length > 0 && <Shelf title="Saved" items={saved} icon={<Star size={16} filled />} />}
      {recent.length > 0 && <Shelf title="Recently played" items={recent} />}

      <section className="shelf">
        <div className="shelf-head">
          <h2>Try it now</h2>
          <span className="muted">Public-domain songs that work offline</span>
        </div>
        <div className="cards">
          {DEMO_SONGS.map((s) => (
            <a key={s.id} className="card song-card" href={hrefFor.demo(s.id)}>
              <div className="card-art" data-type={s.type}>
                <Guitar size={22} />
              </div>
              <div className="card-body">
                <div className="card-title">{s.title}</div>
                <div className="card-sub">{s.artist}</div>
                <div className="card-tags">
                  <span className={`tag t-${s.type.toLowerCase()}`}>{s.type}</span>
                  {s.key && <span className="tag">Key {keyName(s.key)}</span>}
                  <span className="tag">{s.bpm} BPM</span>
                </div>
              </div>
            </a>
          ))}
        </div>
      </section>

      <section className="shelf roadmap">
        <div className="shelf-head">
          <h2>Coming next</h2>
          <span className="muted">Breaking a song down for learners</span>
        </div>
        <div className="roadmap-grid">
          {ROADMAP.map((r) => (
            <div key={r.t} className="road-item">
              <div className="road-title">{r.t}</div>
              <div className="road-desc">{r.d}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function Shelf({ title, items, icon }: { title: string; items: SongRef[]; icon?: React.ReactNode }) {
  return (
    <section className="shelf">
      <div className="shelf-head">
        <h2>
          {icon} {title}
        </h2>
      </div>
      <div className="mini-list">
        {items.map((r) => (
          <a key={r.href} className="mini" href={r.href}>
            <span className="mini-title">{r.title}</span>
            <span className="mini-sub">
              {r.artist} · {r.type}
              {r.key ? ` · ${r.key}` : ''}
            </span>
          </a>
        ))}
      </div>
    </section>
  );
}
