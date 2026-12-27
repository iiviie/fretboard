import { useEffect, useRef, useState } from 'react';
import { firstName, signInHref, signOut, useSession } from '../lib/session';
import { Hint } from './Controls';

/**
 * The app bar's last word: "sign in" (Google), or your first name once signed in; clicking the
 * name offers "sign out" beside it, in place, as removing a song asks "sure?". Nothing at all
 * where sign-in isn't offered (the local server, or no Google keys).
 */
export default function Account() {
  const { me } = useSession();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  // The offer goes away by itself, or when you click anywhere else.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setOpen(false), 8000);
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    addEventListener('mousedown', away);
    return () => {
      clearTimeout(t);
      removeEventListener('mousedown', away);
    };
  }, [open]);

  if (!me?.loginEnabled) return null;
  if (!me.user)
    return (
      <Hint text="Optional: sign in with Google. Everything works without it." side="bottom">
        {/* Read when clicked: the page you're on now is the one to come back to. */}
        <a className="link" href="/api/auth/google" onClick={(e) => (e.currentTarget.href = signInHref())}>
          sign in
        </a>
      </Hint>
    );
  const name = firstName(me.user);
  return (
    <span className={`account ${open ? 'asking' : ''}`} ref={wrap}>
      <Hint text={<>Signed in{me.user.email ? <> as {me.user.email}</> : null}{me.admin ? ' (admin)' : ''}. Click to sign out.</>} side="bottom">
        <button className={`link ${open ? 'on' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`Signed in as ${me.user.name || name}`}>
          {name}
        </button>
      </Hint>
      {open && (
        <button
          className={`link ${leaving ? 'pulse-soft' : ''}`}
          onClick={() => {
            setLeaving(true);
            signOut().finally(() => (setLeaving(false), setOpen(false)));
          }}
        >
          sign out
        </button>
      )}
    </span>
  );
}
