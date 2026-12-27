/**
 * The songs' starter (worker/maker.ts) as Cloudflare would run it, with Docker for its containers: a
 * Durable Object's storage and alarm, and a `ctx.container` that starts the real image. What this
 * leaves out is Cloudflare itself: how fast it starts one, which processor it is, and its network.
 */
import { spawn, spawnSync } from 'node:child_process';
import maker, { SongMaker, type MakerEnv } from '../../../worker/maker';

export interface Start {
  name: string;
  at: number;
  /** Its exit code once it has ended. */
  code: number | null;
  out: string;
}

/**
 * `args`: what `docker run` needs besides the size and the environment the starter gives (the network,
 * the stand-ins' names). `tick` is the cron's minute, and rings the alarm when it is due.
 */
export function starter(env: Omit<MakerEnv, 'MAKER'>, image: string, args: string[]) {
  const starts: Start[] = [];
  const kept = new Map<string, unknown>();
  let alarm: number | null = null;
  let over: Promise<number> = Promise.resolve(0);
  const box = {
    running: false,
    images: { songs: image },
    start(o: { image: string; instance: { vcpu: number; memoryMib: number; diskMb: number }; env: Record<string, string> }) {
      const s: Start = { name: `song-box-maker-${starts.length + 1}`, at: Date.now(), code: null, out: '' };
      starts.push(s);
      box.running = true;
      const { FRETBOARD_RUNNER_TOKEN, ...plain } = o.env;
      const p = spawn(
        'docker',
        ['run', '--rm', '--name', s.name, `--cpus=${o.instance.vcpu}`, `--memory=${o.instance.memoryMib}m`, `--memory-swap=${o.instance.memoryMib}m`, '-e', 'FRETBOARD_RUNNER_TOKEN', ...Object.entries(plain).flatMap(([k, v]) => ['-e', `${k}=${v}`]), ...args, o.image],
        { env: { ...process.env, FRETBOARD_RUNNER_TOKEN }, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      for (const f of [p.stdout, p.stderr]) f.on('data', (d) => ((s.out += d), process.stdout.write(String(d).replace(/^(?=.)/gm, '    '))));
      over = new Promise((ok) =>
        p.on('close', (c) => {
          box.running = false;
          ok((s.code = c ?? -1));
        }),
      );
    },
    async monitor() {
      const code = await over;
      if (code) throw Object.assign(new Error(`the container exited with ${code}`), { exitCode: code });
    },
    async destroy() {
      spawnSync('docker', ['kill', starts.at(-1)!.name]);
    },
    async setInactivityTimeout() {},
  };
  const storage = {
    get: async (k: string) => structuredClone(kept.get(k)),
    put: async (k: string | Record<string, unknown>, v?: unknown) => void (typeof k === 'string' ? kept.set(k, v) : Object.entries(k).forEach(([a, b]) => kept.set(a, b))),
    delete: async (k: string) => kept.delete(k),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => void (alarm = t),
  };
  const all = { ...env } as MakerEnv;
  const object = new SongMaker({ container: box, storage, waitUntil() {} } as unknown as DurableObjectState, all);
  all.MAKER = { idFromName: (n: string) => n, get: () => ({ fetch: (u: string) => object.fetch(new Request(u)) }) } as unknown as DurableObjectNamespace;
  const tick = async () => {
    if (alarm !== null && alarm <= Date.now()) {
      alarm = null;
      await object.alarm();
    }
    const later: Promise<unknown>[] = [];
    await maker.scheduled({ cron: '* * * * *' } as ScheduledController, all, { waitUntil: (p: Promise<unknown>) => void later.push(p) } as ExecutionContext);
    await Promise.all(later);
  };
  return { starts, box, tick, rest: () => (kept.get('restUntil') as number | undefined) ?? 0 };
}
