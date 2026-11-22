import { useEffect, useRef, useState } from 'react';
import { loadMe, useSession, verifyHuman } from '../lib/session';

/**
 * The human check (Cloudflare Turnstile), shown in place of the page when the server wants it:
 * on the public site's first visit in a browser session, and again if the session lapses. One
 * quiet line; the widget itself appears only for the few people it wants to ask something
 * ('interaction-only'). Passing it sets the session cookie and the app goes on.
 */

interface Turnstile {
  render: (el: HTMLElement, o: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptP: Promise<Turnstile> | null = null;
/** Turnstile's script, loaded the first time the check is needed (never on the local server). */
function turnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptP ??= new Promise<Turnstile>((ok, fail) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? ok(window.turnstile) : fail(new Error('no turnstile')));
    s.onerror = () => {
      scriptP = null;
      s.remove();
      fail(new Error('script'));
    };
    document.head.appendChild(s);
  });
  return scriptP;
}

/** After this many failed tries in a row, say so in plain words (the widget keeps trying). */
const TRIES = 3;

export default function HumanCheck({ theme }: { theme: 'dark' | 'light' }) {
  const { me, error } = useSession();
  const siteKey = me?.turnstileSiteKey ?? null;
  const box = useRef<HTMLDivElement>(null);
  const [fails, setFails] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!siteKey || !box.current) return;
    let dead = false;
    let id: string | null = null;
    let timer = 0;
    let n = 0;
    // Each failure: try again, a little later each time (1.5 s, 3 s, … 12 s).
    const again = () => {
      if (dead) return;
      n++;
      setFails((f) => f + 1);
      clearTimeout(timer);
      timer = window.setTimeout(() => id && !dead && window.turnstile?.reset(id), 1500 * Math.min(8, 2 ** (n - 1)));
    };
    turnstile().then(
      (t) => {
        if (dead || !box.current) return;
        setBlocked(false);
        id = t.render(box.current, {
          sitekey: siteKey,
          theme,
          appearance: 'interaction-only',
          action: 'open',
          retry: 'never',
          callback: (token: string) => {
            verifyHuman(token).then(
              (ok) => !ok && again(),
              () => again(),
            );
          },
          'error-callback': () => {
            again();
            return true;
          },
          'expired-callback': () => id && t.reset(id),
          'timeout-callback': () => id && t.reset(id),
        });
      },
      () => !dead && setBlocked(true),
    );
    return () => {
      dead = true;
      clearTimeout(timer);
      if (id) window.turnstile?.remove(id);
    };
  }, [siteKey, theme, round]);

  const retry = () => {
    setFails(0);
    if (!siteKey) void loadMe(true);
    else setRound((r) => r + 1);
  };

  // What went wrong, in plain words, with a way to try again.
  const problem = error
    ? `${error} · check your connection`
    : blocked
      ? 'the check couldn’t load · something may be blocking challenges.cloudflare.com'
      : me && !siteKey
        ? 'the check isn’t set up on this server'
        : fails >= TRIES
          ? 'the check didn’t go through · try again, or reload the page'
          : null;

  return (
    <div className="human-check" role="status" aria-live="polite">
      <p className={problem ? 'human-line' : 'human-line pulse-soft'}>{problem ?? 'checking you’re human'}</p>
      <div className="human-widget" ref={box} />
      {problem && (
        <button className="link" onClick={retry}>
          try again
        </button>
      )}
    </div>
  );
}
