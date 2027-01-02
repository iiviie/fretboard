import { describe, expect, it } from 'vitest';
import { createTrail } from './trail';

/** A small browser history: entries with a hash and a state, and the events a real one sends. */
function browser(hash = '#/', safari = false) {
  const entries: { hash: string; state: unknown }[] = [{ hash, state: null }];
  let i = 0;
  const on: Record<string, (() => void)[]> = { popstate: [], hashchange: [] };
  const tell = (from: string) => {
    on.popstate.forEach((f) => f());
    if (entries[i].hash !== from) on.hashchange.forEach((f) => f());
  };
  const step = (d: number) => {
    if (!entries[i + d]) return;
    const from = entries[i].hash;
    i += d;
    tell(from);
  };
  const goto = (to: string, replace: boolean) => {
    const from = entries[i].hash;
    if (!replace) entries.splice(++i);
    entries[i] = { hash: to, state: replace && safari ? entries[i].state : null };
    tell(from);
  };
  return {
    scrollY: 0,
    entries,
    history: {
      get state() {
        return entries[i].state;
      },
      pushState(state: unknown) {
        const h = entries[i].hash;
        entries.splice(++i);
        entries[i] = { hash: h, state };
      },
      replaceState(state: unknown) {
        entries[i] = { ...entries[i], state };
      },
      back: () => step(-1),
      forward: () => step(1),
      scrollRestoration: 'auto' as ScrollRestoration,
    },
    location: {
      get hash() {
        return entries[i].hash;
      },
      set hash(to: string) {
        goto(to, false);
      },
      replace: (to: string) => goto(to, true),
    },
    addEventListener: (t: 'popstate' | 'hashchange', f: () => void) => void on[t].push(f),
  };
}

describe('Back', () => {
  it('finds a page as far down as it was left, and a new page at its top', () => {
    const w = browser('#/search?q=a');
    const t = createTrail(w);
    w.scrollY = 1202;
    w.location.hash = '#/tab?url=x';
    expect(t.place().y).toBeUndefined();
    w.scrollY = 40;
    w.history.back();
    expect(t.place().y).toBe(1202);
    w.history.forward();
    expect(t.place().y).toBe(40);
  });

  it('keeps two visits to the same page apart', () => {
    const w = browser('#/');
    const t = createTrail(w);
    t.place().q = 'creep';
    w.location.hash = '#/search?q=creep';
    w.location.hash = '#/';
    expect(t.place().q).toBeUndefined();
    w.history.back();
    w.history.back();
    expect(t.place().q).toBe('creep');
  });

  it('closes what is open over a page first, and the page stays', () => {
    const w = browser('#/song/a');
    const t = createTrail(w);
    const page = t.id();
    t.open('search');
    expect(t.over()).toBe('search');
    w.history.back();
    expect(t.over()).toBeNull();
    expect(w.location.hash).toBe('#/song/a');
    expect(t.id()).toBe(page);
  });

  it('closing by hand leaves no entry to press Back through', () => {
    const w = browser('#/');
    const t = createTrail(w);
    w.location.hash = '#/song/a';
    t.open('search');
    t.close();
    expect(t.over()).toBeNull();
    w.history.back();
    expect(w.location.hash).toBe('#/');
  });

  it('returns from a page chosen in the search box to the page under it, with the box closed', () => {
    const w = browser('#/song/a');
    const t = createTrail(w);
    t.open('search');
    t.go('#/song/b');
    expect(w.location.hash).toBe('#/song/b');
    expect(t.over()).toBeNull();
    w.history.back();
    expect(w.location.hash).toBe('#/song/a');
    expect(t.over()).toBeNull();
    expect(w.entries).toHaveLength(2);
  });

  it('choosing the page you are on only closes the box', () => {
    const w = browser('#/song/a');
    const t = createTrail(w);
    const page = t.id();
    t.open('search');
    t.go('#/song/a');
    expect(t.over()).toBeNull();
    expect(t.id()).toBe(page);
  });

  it('one thing over the page at a time, on one entry', () => {
    const w = browser('#/song/a');
    const t = createTrail(w);
    t.open('keys');
    t.open('search');
    expect(t.over()).toBe('search');
    w.history.back();
    expect(t.over()).toBeNull();
    expect(w.location.hash).toBe('#/song/a');
  });

  it('a reload with the box open starts with it closed', () => {
    const w = browser('#/song/a');
    createTrail(w).open('search');
    const again = createTrail(w);
    expect(again.over()).toBeNull();
    expect(w.history.state).not.toHaveProperty('over');
  });

  it('tells its listeners once per move', () => {
    const w = browser('#/');
    const t = createTrail(w);
    let n = 0;
    t.subscribe(() => n++);
    w.location.hash = '#/search?q=a';
    expect(n).toBe(1);
    t.open('search');
    expect(n).toBe(2);
    t.close();
    expect(n).toBe(3);
  });
});

describe('an address put in the place of another, in Safari, which keeps the old one\u2019s state', () => {
  it('is another page, and the app is told', () => {
    const w = browser('#/hear', true);
    const t = createTrail(w);
    const was = t.id();
    let told = 0;
    t.subscribe(() => told++);
    w.location.replace('#/chords/mine-1');
    expect(told).toBe(1);
    expect(t.id()).not.toBe(was);
  });

  it('closes the search it was picked in, and Back returns to the page under it', () => {
    const w = browser('#/retune', true);
    const t = createTrail(w);
    const was = t.id();
    t.open('palette');
    let told = 0;
    t.subscribe(() => told++);
    t.go('#/search?q=wonderwall');
    expect(told).toBe(1);
    expect(t.over()).toBeNull();
    expect(t.id()).not.toBe(was);
    w.history.back();
    expect(t.id()).toBe(was);
    expect(t.over()).toBeNull();
    expect(w.location.hash).toBe('#/retune');
  });
});
