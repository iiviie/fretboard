/**
 * Can this browser play the stems file (ten channels of Opus in WebM)? Safari says it can
 * (canPlayType, mediaCapabilities), reads the header, then stalls for ever without an error. So it is
 * tried: a tenth of a second of ten silent channels has to become playable, beside the same in stereo,
 * which every browser plays (a slow machine is slow at both). Nothing is fetched and no tap is needed.
 */
import { load, save } from './storage';

export type PartsVerdict = 'unknown' | 'yes' | 'no';

const TEN = 'data:audio/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAQaEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggFYTbuMU6uEHFO7a1OsggQE7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDJXQYxMYXZmNjMuMS4xMDJEiYhAYAAAAAAAABZUrmv9rgEAAAAAAAB014EBc8WIcpph+Oj7pgScgQAitZyDdW5kiIEAhoZBX09QVVNWqoNjLqBWu4QExLQAg4ECI+ODhAExLQDhkZ+BCrWIQOdwAAAAAABiZIEQVe6BAGOin09wdXNIZWFkAQo4AYC7AAAAAP8KAAABAgMEBQYHCAkSVMNn+3Nzn2PAgGfImUWjh0VOQ09ERVJEh4xMYXZmNjMuMS4xMDJzc9ZjwItjxYhymmH46PumBGfIoUWjh0VOQ09ERVJEh5RMYXZjNjMuMS4xMDIgbGlib3B1c2fIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDAuMTI4MDAwMDAwAB9DtnVCJueBAKPTgQAAgAgGC+Y7I6tgCAYL5jsjq2AIBgvmOyOrYAgGC+Y7I6tgCAYL5jsjq2AIBgvmOyOrYAgGC+Y7I6tgCAYL5jsjq2AIBgvmOyOrYAgL5jsjq2CjyYEAFYAIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYICKyzDsajyYEAKYAIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYICKyzDsajyYEAPYAIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYICKyzDsajyYEAUYAIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYICKyzDsajyYEAZYAIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYICKyzDsag1aHJgQB5AAgFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggFCKyzDsYIBQissw7GCAUIrLMOxggIrLMOxpuBB3WihADN/mAcU7trkbuPs4EAt4r3gQHxggHY8IED';
const TWO = 'data:audio/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAKbEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggFMTbuMU6uEHFO7a1OsggKF7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDJXQYxMYXZmNjMuMS4xMDJEiYhAYAAAAAAAABZUrmvxrgEAAAAAAABo14EBc8WII9U8hXiSZAmcgQAitZyDdW5kiIEAhoZBX09QVVNWqoNjLqBWu4QExLQAg4ECI+ODhAExLQDhkZ+BArWIQOdwAAAAAABiZIEQVe6BAGOik09wdXNIZWFkAQI4AYC7AAAAAAASVMNn+3Nzn2PAgGfImUWjh0VOQ09ERVJEh4xMYXZmNjMuMS4xMDJzc9ZjwItjxYgj1TyFeJJkCWfIoUWjh0VOQ09ERVJEh5RMYXZjNjMuMS4xMDIgbGlib3B1c2fIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDAuMTI4MDAwMDAwAB9DtnVAs+eBAKOTgQAAgHgL5ME27MWNjElGmaQmsKOVgQAVgHgHyXIn4UTqVfHwwNXd6VJgo5aBACmAeAfJecjJV8CiEiP672fzZMDgo5aBAD2AeAfJecjJV8CiEiP672fzZMDgo5aBAFGAeAfJecjJV8CiEiP672fzZMDgo5aBAGWAeAfJecjJV8CiEiP672fzZMDgoKKhloEAeQB4B8l5yMlXwKISI/rvZ/NkwOCbgQd1ooQAzf5gHFO7a5G7j7OBALeK94EB8YIBzPCBAw==';

/** How long the ten channels get after the stereo has shown what the browser needs. */
const EXTRA = 1500;
/** Neither became playable by then: this says nothing about the ten channels. */
const LIMIT = 8000;

/** What the probe needs of an audio element. */
export interface ProbeElement {
  src: string;
  load(): void;
  addEventListener(type: string, f: () => void): void;
}

/** Tries both; 'unknown' when even the stereo didn't come. */
export function tryParts(make: () => ProbeElement, extra = EXTRA, limit = LIMIT): Promise<PartsVerdict> {
  return new Promise((done) => {
    const timers = [setTimeout(() => done('unknown'), limit)];
    const end = (v: PartsVerdict) => {
      timers.forEach(clearTimeout);
      done(v);
    };
    const ten = make();
    ten.addEventListener('canplay', () => end('yes'));
    ten.addEventListener('error', () => end('no'));
    const two = make();
    two.addEventListener('canplay', () => timers.push(setTimeout(() => end('no'), extra)));
    for (const [el, src] of [[ten, TEN], [two, TWO]] as const) {
      el.src = src;
      // Before a tap an iPhone reads no further than the header, unless load() is called.
      el.load();
    }
  });
}

let verdict: PartsVerdict | null = null;
let trying = false;
const subs = new Set<() => void>();
const KEY = 'partsProbe';

/** What is known now (this browser version's answer is remembered, so the setup needn't wait for it). */
export function partsVerdict(): PartsVerdict {
  if (verdict === null) {
    const was = load<{ ua?: string; plays?: boolean } | null>(KEY, null);
    verdict = was && was.ua === navigator.userAgent && typeof was.plays === 'boolean' ? (was.plays ? 'yes' : 'no') : 'unknown';
  }
  return verdict;
}

/** Find out, if it isn't known yet. */
export function probeParts() {
  if (partsVerdict() !== 'unknown' || trying) return;
  trying = true;
  const make = () => new Audio();
  // A "no" is asked twice: a machine out of breath can be late once.
  void tryParts(make).then((v) => (v === 'no' ? tryParts(make, 2 * EXTRA) : v)).then((v) => {
    trying = false;
    // Still not known: let the file itself be tried (the player gives up on it by itself).
    verdict = v === 'unknown' ? 'yes' : v;
    if (v !== 'unknown') save(KEY, { ua: navigator.userAgent, plays: v === 'yes' });
    subs.forEach((f) => f());
  });
}

export function onPartsVerdict(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
