/**
 * A build's report: every measurement, each gate's verdict and one plain sentence per stage.
 * Written to data/songs/<id>.report.json and committed (numbers and verdicts only).
 */

export type Status = 'pass' | 'warn' | 'fail' | 'skipped';
export type Value = number | string | boolean | null;

export interface Gate {
  name: string;
  value: Value;
  /** How the value is judged, readable: "≤ 0.03", "== 3 (mod 12)". */
  threshold: string;
  /** null: couldn't be measured (counts as a warning, never as a pass). */
  ok: boolean | null;
  /** A failed hard gate fails the stage; a failed soft gate only warns. */
  severity: 'hard' | 'soft';
  why: string;
  /**
   * A soft gate whose failure leaves the result usable with a caveat: 'beats' (the beat grid is at
   * the wrong metrical level or unverified: chords line up, the beat display may not), 'drift' (the
   * source changed since the recipe: the build judged what is there now), 'weak' (in the warning
   * band of a two-level gate: usable, but closer to failing than a good song is), 'requester' (the
   * requester supplied this recording: it is used as they asked, labelled unverified), 'sheet' (the
   * sheet's capo / tuning note disagrees with the recording; the scan's shift is used), 'cut' (the
   * recording is another cut than the transcription's own, so its span may differ), 'approx' (the
   * part's own onset gate is blind; independent drum and pitch checks place it: timing approximate),
   * 'edit' (the recording matches a secondary version only: a shorter or other edit), 'pitch' (it
   * sits off concert pitch while its length matches a known version: its own pitch).
   */
  caveat?: 'beats' | 'drift' | 'weak' | 'requester' | 'sheet' | 'cut' | 'approx' | 'edit' | 'pitch';
}

export interface StageReport {
  status: Status;
  measurements: Record<string, unknown>;
  gates: Gate[];
  /** One plain sentence a user could read. */
  message: string;
  seconds: number;
  /** The stage's own gates passed (or only warned), but it is unusable because this stage failed. */
  blockedBy?: 'recording';
}

export const STAGES = ['reference', 'recording', 'chords', 'tab', 'stems'] as const;
export type StageName = (typeof STAGES)[number];

/** synced-approx: placed by independent checks (drum part, pitch, kick/snare) where the part's own onset gate is blind: "timing approximate". */
export type SyncVerdict = 'synced' | 'synced-beats-unreliable' | 'synced-approx' | 'unsynced' | 'none';

export interface Overall {
  chords: SyncVerdict;
  tab: SyncVerdict;
  /** ok-unlisted-cut: no source lists this length, but it is in tune and the chords or tab confirm it. */
  recording: 'ok' | 'ok-unlisted-cut' | 'ok-other-cut' | 'unverified' | 'fail' | 'none';
  /** ok also when the only doubt is how cleanly Demucs separated (the mixer's full mix stays exact). */
  stems: 'ok' | 'none';
  /** Stages that passed on their own but are unusable because the recording failed: redo the recording, not them. */
  blocked: StageName[];
  /** Why a 'synced…' verdict carries a caveat, per stage. */
  caveats: Partial<Record<StageName, string[]>>;
}

export interface Report {
  pipeline: number;
  id: string;
  artist: string;
  title: string;
  builtAt: string;
  recipeHash: string;
  stages: Record<StageName, StageReport>;
  overall: Overall;
  /** The recipe's alsoTabs, each built and judged as the tab stage is (`key`: tabKey), with its own verdict. */
  alsoTabs?: { key: string; stage: StageReport; verdict: SyncVerdict }[];
  tools: { recipe: Record<string, unknown>; actual: Record<string, unknown>; mismatches: string[]; nondeterminism: string[] };
}

/* ---------------- gates ---------------- */

type Cmp = '<=' | '>=' | '<' | '>' | '==';

/** A gate comparing a number with a threshold. A missing value can't pass: ok is null. */
export function gate(name: string, value: number | null | undefined, cmp: Cmp, threshold: number, why: string, severity: 'hard' | 'soft' = 'hard'): Gate {
  const v = value === undefined || value === null || Number.isNaN(value) ? null : value;
  const ok =
    v === null
      ? null
      : cmp === '<='
        ? v <= threshold
        : cmp === '>='
          ? v >= threshold
          : cmp === '<'
            ? v < threshold
            : cmp === '>'
              ? v > threshold
              : v === threshold;
  return { name, value: v === null ? null : round(v), threshold: `${cmp.replace('<=', '≤').replace('>=', '≥')} ${round(threshold)}`, ok, severity, why };
}

/** A gate whose verdict was worked out elsewhere (a match, a presence check). */
export function check(name: string, value: Value, ok: boolean | null, threshold: string, why: string, severity: 'hard' | 'soft' = 'hard'): Gate {
  return { name, value: typeof value === 'number' ? round(value) : value, threshold, ok, severity, why };
}

/**
 * A two-level gate: pass at or beyond `passAt`, a soft warning (caveat 'weak') between, a hard
 * failure beyond `failAt`. `higher`: whether bigger values are better.
 */
export function banded(name: string, value: number | null | undefined, higher: boolean, passAt: number, failAt: number, why: string): Gate {
  const v = value === undefined || value === null || Number.isNaN(value) ? null : value;
  const threshold = higher ? `≥ ${round(passAt)} (warn ≥ ${round(failAt)})` : `≤ ${round(passAt)} (warn ≤ ${round(failAt)})`;
  if (v === null) return { name, value: null, threshold, ok: null, severity: 'hard', why };
  const pass = higher ? v >= passAt : v <= passAt;
  const fail = higher ? v < failAt : v > failAt;
  return { name, value: round(v), threshold, ok: pass, severity: fail ? 'hard' : 'soft', why, ...(pass || fail ? {} : { caveat: 'weak' as const }) };
}

export const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** fail if a hard gate failed; warn if a soft gate failed or anything couldn't be measured; else pass. */
export function stageStatus(gates: Gate[]): Status {
  if (gates.some((g) => g.ok === false && g.severity === 'hard')) return 'fail';
  if (gates.some((g) => g.ok === false || g.ok === null)) return 'warn';
  return 'pass';
}

/** A stage that didn't run. `available`: its content exists (playable with the synth) but couldn't be lined up. */
export const skipped = (message: string, available = false): StageReport => ({ status: 'skipped', measurements: available ? { available: true } : {}, gates: [], message, seconds: 0 });

/** A stage that threw: a failure with the real message, never a crash of the build. */
export const crashed = (e: unknown, seconds: number, measurements: Record<string, unknown> = {}): StageReport => {
  const m = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim().slice(0, 400);
  return { status: 'fail', measurements: { ...measurements, error: m }, gates: [check('ran', m, false, 'no error', 'The stage must run to the end.')], message: `This stage failed to run: ${m}`, seconds };
};

/**
 * What the app may claim. Chords / tab are "synced" only when their stage passed, or failed only
 * gates that leave a caveat (beat display, a changed source), and the recording didn't fail: a bad
 * result shown as good is the worst outcome. A wrong recording poisons everything after it; such
 * stages are listed in `blocked` when their own gates were fine.
 */
export function overallOf(stages: Record<StageName, StageReport>): Overall {
  const rec = stages.recording.status;
  const recFailed = rec === 'fail';
  const blocked: StageName[] = [];
  const caveats: Overall['caveats'] = {};
  const verdict = (name: StageName): SyncVerdict => {
    const s = stages[name];
    if (s.status === 'skipped') return s.measurements.available ? 'unsynced' : 'none';
    const notOk = s.gates.filter((g) => g.ok !== true);
    const usable = s.status === 'pass' || (s.status === 'warn' && notOk.every((g) => g.caveat));
    if (recFailed) {
      if (usable) blocked.push(name);
      return 'unsynced';
    }
    if (!usable) return 'unsynced';
    if (notOk.length) caveats[name] = notOk.map((g) => `${g.name}: ${g.value ?? 'unverified'}`);
    return notOk.some((g) => g.caveat === 'approx') ? 'synced-approx' : notOk.some((g) => g.caveat === 'beats') ? 'synced-beats-unreliable' : 'synced';
  };
  return {
    chords: verdict('chords'),
    tab: verdict('tab'),
    recording:
      rec === 'skipped'
        ? 'none'
        : recFailed
          ? 'fail'
          : ((stages.recording.measurements.verdict as Overall['recording'] | undefined) ?? (rec === 'pass' ? 'ok' : 'unverified')),
    stems: (stages.stems.status === 'pass' || stages.stems.status === 'warn') && !recFailed ? 'ok' : 'none',
    blocked,
    caveats,
  };
}

/* ---------------- tables ---------------- */

const mark = (g: Gate) => (g.ok === null ? '?' : g.ok ? 'ok' : g.severity === 'hard' ? 'FAIL' : 'warn');
const stageCell = (s: StageReport) => (s.blockedBy ? `${s.status} (blocked by ${s.blockedBy})` : s.status);
const show = (v: Value) => (v === null ? '–' : typeof v === 'number' ? String(round(v)) : String(v));

/** Fixed-width text table. */
export function textTable(rows: string[][]): string {
  const w = rows[0].map((_, c) => Math.max(...rows.map((r) => (r[c] ?? '').length)));
  return rows.map((r) => r.map((x, c) => (x ?? '').padEnd(w[c])).join('  ').trimEnd()).join('\n');
}

/** One song: a row per gate. */
export function reportTable(r: Report): string {
  const rows = [['stage', 'gate', 'value', 'threshold', 'verdict']];
  for (const s of STAGES) {
    const st = r.stages[s];
    rows.push([s, `[${stageCell(st)}]`, '', '', `${st.seconds}s`]);
    for (const g of st.gates) rows.push(['', g.name, show(g.value), g.threshold, mark(g)]);
  }
  const o = r.overall;
  return `${r.artist} – ${r.title} (${r.id})\n${textTable(rows)}\noverall: chords ${o.chords}, tab ${o.tab}, recording ${o.recording}, stems ${o.stems}${o.blocked.length ? ` (blocked by the recording: ${o.blocked.join(', ')})` : ''}`;
}

/** Several songs: a row per gate, a column per song ("value verdict"). */
export function comparisonTable(reports: Report[], label: (r: Report) => string = (r) => r.id): string {
  const keys: string[] = [];
  for (const s of STAGES)
    for (const r of reports)
      for (const g of r.stages[s].gates) {
        const k = `${s}.${g.name}`;
        if (!keys.includes(k)) keys.push(k);
      }
  const rows = [['gate', 'threshold', ...reports.map(label)]];
  for (const s of STAGES) rows.push([`${s} (status)`, '', ...reports.map((r) => stageCell(r.stages[s]))]);
  for (const k of keys) {
    const [s, name] = [k.slice(0, k.indexOf('.')), k.slice(k.indexOf('.') + 1)];
    const any = reports.map((r) => r.stages[s as StageName].gates.find((g) => g.name === name));
    rows.push([k, any.find(Boolean)?.threshold ?? '', ...any.map((g) => (g ? `${show(g.value)} ${mark(g)}` : '·'))]);
  }
  for (const f of ['chords', 'tab', 'recording', 'stems'] as const) rows.push([`overall.${f}`, '', ...reports.map((r) => r.overall[f])]);
  rows.push(['overall.blocked', '', ...reports.map((r) => r.overall.blocked.join('+') || '–')]);
  return textTable(rows);
}
