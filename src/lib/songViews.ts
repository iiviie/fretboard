/**
 * One song's set of views, the same wherever you meet it (a search row, the chords page, a UG tab
 * page, the Songsterr page): the guitar views first (chords, tab, full tab), the rest (bass,
 * ukulele, other transcriptions) folded under "more". Pure: the pages and the search page build
 * it from what they know (a catalog entry's checked views, UG's best version of each kind, the
 * Songsterr transcription from src/lib/related.ts).
 */
import { hrefFor, parseRoute, siteOf } from './routes';
import { SITE_NAME, type Site } from './sites';

export interface ViewLink {
  /** What it says: chords, tab, full tab, bass, ukulele, or what another transcription adds ("acoustic"). */
  label: string;
  href: string;
  /** Where it leads instead, on another site, while it can't be read here. */
  out?: string;
  /** Said on hover. */
  hint: string;
  /** How the "more" list names it, when that needs more than the label ("full tab · acoustic"). */
  menu?: string;
}

export interface ViewSet {
  main: ViewLink[];
  more: ViewLink[];
}

export interface SongsterrView {
  id: number;
  title: string;
  others: { id: number; title: string }[];
  machine?: boolean;
}

export interface ViewsInput {
  /** The song's own title, to name its other transcriptions by what they add ("(Acoustic)" → "acoustic"). */
  title: string;
  /** A catalog song's checked views (chords from UG; tab from Songsterr or flat.io). */
  entry?: { views: { label: string; href: string; from: string }[] } | null;
  /** UG's best version of each kind: chords, tab, bass, ukulele. */
  ug: { label: string; url: string }[];
  songsterr: SongsterrView | null;
  /** The visitor's own tabs of the song that have no other address (src/lib/ownTabs.ts ownViews). */
  own?: { label: string; href: string }[];
  /** Its chords are by ear (src/lib/ear.ts), not its sheet's. */
  byEar?: boolean;
  /** Where a view that can't be read here leads (src/lib/ownTabs.ts outside). */
  outside?: (href: string) => string | null;
  /** The page this set is shown on: the link of its kind points here (and is lit), and shows even when it'd be folded. */
  current?: { href: string; label: string } | null;
}

const UG_HINT: Record<string, string> = {
  chords: 'The chord sheet, from Ultimate Guitar.',
  tab: 'A guitar tab in text, from Ultimate Guitar.',
  bass: 'A bass tab, from Ultimate Guitar.',
  ukulele: 'Ukulele chords, from Ultimate Guitar.',
};

const FULL_HINT = 'Songsterr’s full transcription: every instrument in real rhythm. Choose lead, rhythm, acoustic or bass there.';
const OWN_HINT = 'The one you added, kept in this browser.';
const EAR_TAB_HINT = 'A tab a program made from the recording: mostly an arrangement of its chords.';
const MACHINE_HINT = 'Songsterr’s machine transcription: every instrument in real rhythm, but made by a program, so it may be rough.';

/** Words only, for naming what a transcription's title adds. */
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}&']+/gu, ' ').trim();

/** What another transcription's title adds to the song's ("Hotel California (Live 1977)" → "live 1977"). */
export function otherLabel(title: string, songTitle: string): string {
  const t = words(title);
  const b = words(songTitle);
  const rest = t.startsWith(b) ? t.slice(b.length).trim() : t;
  return rest || t;
}

/** The label a catalog view goes by: its transcription is the "full tab". */
export function viewWord(v: { label: string; href: string }): string {
  return v.label === 'tab' && /^#\/(songsterr|score)\//.test(v.href) ? 'full tab' : v.label;
}

const isEarTab = (v: { href: string }) => parseRoute(v.href).name === 'earTab';

/**
 * A catalog song's views in the order they are offered: the tab made from its chords stands before a full tab on
 * Songsterr, which mostly leads away, and after one on flat.io, which opens here and is the song's real tab.
 */
export function inOrder<V extends { href: string }>(views: V[]): V[] {
  const ear = views.find(isEarTab);
  const at = views.findIndex((v) => parseRoute(v.href).name === 'songsterr');
  if (!ear || at < 0 || views.indexOf(ear) < at) return views;
  const rest = views.filter((v) => v !== ear);
  return [...rest.slice(0, at), ear, ...rest.slice(at)];
}

export function songViews(o: ViewsInput): ViewSet {
  const ug = new Map(o.ug.map((v) => [v.label, v.url]));
  const entry = new Map((o.entry?.views ?? []).map((v) => [viewWord(v), v]));
  const main: ViewLink[] = [];
  const more: ViewLink[] = [];

  const chords = entry.get('chords')?.href ?? (ug.has('chords') ? hrefFor.ug(ug.get('chords')!) : null);
  if (chords) main.push({ label: 'chords', href: chords, hint: entry.get('chords')?.from === 'people' ? 'Chords people wrote down.' : o.byEar ? 'Chords a program worked out from the recording.' : entry.has('chords') ? 'The chord sheet, checked against the recording.' : UG_HINT.chords });
  // A catalog song's own "tab" is the UG text tab only when it isn't a transcription.
  const tab = entry.get('tab')?.href ?? (ug.has('tab') ? hrefFor.ug(ug.get('tab')!) : null);
  const strum = entry.get('strum');
  const tabHint = strum ? 'The written tune, note by note. A program chose the frets.' : entry.get('tab')?.from === 'people' ? 'A tab a program arranged from the chords.' : tab && isEarTab({ href: tab }) ? EAR_TAB_HINT : UG_HINT.tab;
  const tabView: ViewLink | null = !tab ? null : { label: 'tab', href: tab, hint: tabHint };
  const full = entry.get('full tab');
  // (As inOrder has it.)
  const last = !!tabView && isEarTab(tabView) && full?.from === 'flat.io';
  if (tabView && !last) main.push(tabView);
  if (full) main.push({ label: 'full tab', href: full.href, hint: full.from === 'flat.io' ? 'A full transcription on flat.io, in real rhythm.' : FULL_HINT });
  else if (o.songsterr) main.push({ label: 'full tab', href: hrefFor.songsterr(o.songsterr.id), hint: o.songsterr.machine ? MACHINE_HINT : FULL_HINT });
  if (last) main.push(tabView!);
  if (strum) main.push({ label: 'strum', href: strum.href, hint: 'Its chords in a plain strum, arranged by a program.' });

  for (const label of ['bass', 'ukulele']) if (ug.has(label)) more.push({ label, href: hrefFor.ug(ug.get(label)!), hint: UG_HINT[label] });
  for (const t of o.songsterr?.others ?? []) more.push({ label: otherLabel(t.title, o.title), menu: `full tab · ${otherLabel(t.title, o.title)}`, href: hrefFor.songsterr(t.id), hint: `Another full transcription on Songsterr: “${t.title}”.` });

  for (const v of o.own ?? []) main.push({ ...v, hint: OWN_HINT });

  // Nothing guitar-first (a ukulele-only song): what there is shows in the row, not behind "more".
  if (!main.length) main.push(...more.splice(0));

  // This page: its kind points here, lit; a folded kind (or a page the set doesn't know) shows at the end of the row.
  const c = o.current;
  if (c) {
    // (The visitor's own at its own address is found by that: "yours".)
    const here = main.findIndex((v) => v.href === c.href);
    const at = here >= 0 ? here : main.findIndex((v) => v.label === c.label);
    const folded = more.findIndex((v) => v.label === c.label || v.href === c.href);
    if (at >= 0) main[at] = { ...main[at], href: c.href };
    else if (folded >= 0) main.push({ ...more.splice(folded, 1)[0], href: c.href });
    else main.push({ label: c.label, href: c.href, hint: UG_HINT[c.label] ?? FULL_HINT });
  }
  const lead = (v: ViewLink): ViewLink => {
    const out = v.href === c?.href ? null : o.outside?.(v.href);
    return out ? { ...v, out, hint: `On ${SITE_NAME[siteOf(v.href)!]}, which doesn’t let Fretboard show its tabs.` } : v;
  };
  return { main: main.map(lead), more: more.map(lead) };
}

/**
 * What to read when this page can't be had: the chords, else the full tab, else what there is. While its
 * site doesn't answer at all, only what comes from another one; never what is on a site that refuses
 * (`refused`), unless the visitor's own stands there (`own`, by address).
 */
export function insteadOf(views: ViewSet, current: string, siteDown: boolean, refused: readonly Site[] = [], own: (href: string) => boolean = () => false): ViewLink | null {
  const open = (v: ViewLink) => {
    const site = siteOf(v.href);
    return !site || own(v.href) || !(refused.includes(site) || (siteDown && site === siteOf(current)));
  };
  const others = views.main.filter((v) => v.href !== current && open(v));
  return others.find((v) => v.label === 'chords') ?? others.find((v) => v.label === 'full tab') ?? others[0] ?? null;
}
