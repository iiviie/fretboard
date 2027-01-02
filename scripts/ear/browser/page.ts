/** The page compare.ts drives: hears one song of its server's with src/lib/hear, and gives back what it heard. */
import { hearSong, soundOf } from '../../../src/lib/hear/hear';
import type { Size } from '../../../src/lib/hear/models';

interface Want {
  name: string;
  size: Size;
  gpu: boolean;
  threads?: number;
  /** The sound as the Python had it, not the file. */
  same?: boolean;
}
const put = (path: string, v: Float32Array | Float64Array | string) => fetch(path, { method: 'POST', body: typeof v === 'string' ? v : (Float32Array.from(v).buffer as ArrayBuffer) });

(window as unknown as { hear: (w: Want) => Promise<unknown> }).hear = async ({ name, size, gpu, threads, same }) => {
  const file = await (await fetch(same ? `/sound/${name}` : `/songs/${name}`)).arrayBuffer();
  const t0 = performance.now();
  const y = same ? new Float32Array(file) : await soundOf(file);
  const t1 = performance.now();
  await put(`/heard/${name}/y`, y);
  const t2 = performance.now();
  const r = await hearSong(y, { models: new URL('/models/', location.href).href, size, gpu, threads, keep: true });
  const t3 = performance.now();
  const { rms: _, seconds, tune, there: __, ...tables } = r.heard!;
  for (const [k, m] of Object.entries(tables)) if (m && typeof m === 'object' && 'v' in m) await put(`/heard/${name}/${k}`, m.v);
  await put(`/heard/${name}/told`, JSON.stringify({ told: r.told, tab: r.tab }));
  return { by: r.by, seconds, tune, decode: Math.round(t1 - t0), all: Math.round(t3 - t2), took: r.took, isolated: crossOriginIsolated, threads: threads ?? navigator.hardwareConcurrency };
};
