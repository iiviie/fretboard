/**
 * Files out of a zip (.mxl and .gp are zips), with the browser's own inflate. A file that opens to more
 * than `max` bytes is refused while it is being opened, whatever its header says.
 */
export const NO_INFLATE = 'This browser can’t open packed files. Use a newer one, or save it as .musicxml.';

const isZip = (d: Uint8Array) => d.length > 22 && d[0] === 0x50 && d[1] === 0x4b && (d[2] === 3 || d[2] === 5);
export { isZip };

interface Entry {
  name: string;
  method: number;
  size: number;
  at: number;
}

const broken = () => new Error('That file is damaged: it can’t be unpacked.');

/** What the zip holds, read from the list at its end. */
export function zipNames(d: Uint8Array): string[] {
  return entries(d).map((e) => e.name);
}

function entries(d: Uint8Array): Entry[] {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let end = d.length - 22;
  const first = Math.max(0, end - 0xffff);
  while (end >= first && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < first || end < 0) throw broken();
  const n = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  const out: Entry[] = [];
  for (let i = 0; i < n; i++) {
    if (at + 46 > d.length || v.getUint32(at, true) !== 0x02014b50) throw broken();
    const [nameLen, extra, note] = [v.getUint16(at + 28, true), v.getUint16(at + 30, true), v.getUint16(at + 32, true)];
    if (v.getUint16(at + 8, true) & 1) throw new Error('That file is locked with a password.');
    out.push({ name: new TextDecoder().decode(d.subarray(at + 46, at + 46 + nameLen)), method: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), at: v.getUint32(at + 42, true) });
    at += 46 + nameLen + extra + note;
  }
  return out;
}

/** One file of the zip, unpacked. */
export async function unzip(d: Uint8Array, name: string, max: number): Promise<Uint8Array> {
  const e = entries(d).find((x) => x.name === name);
  if (!e || e.at + 30 > d.length) throw broken();
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const from = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true);
  const raw = d.subarray(from, from + e.size);
  const tooBig = () => new Error(`That file unpacks to more than ${Math.round(max / 1024 / 1024)} MB.`);
  if (e.method === 0) {
    if (raw.length > max) throw tooBig();
    return raw.slice();
  }
  if (e.method !== 8) throw broken();
  let inflate: DecompressionStream;
  try {
    inflate = new DecompressionStream('deflate-raw');
  } catch {
    throw new Error(NO_INFLATE);
  }
  const reader = new Blob([raw as BlobPart]).stream().pipeThrough(inflate as ReadableWritablePair<Uint8Array, BufferSource>).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let r: ReadableStreamReadResult<Uint8Array>;
    try {
      r = await reader.read();
    } catch {
      throw broken();
    }
    if (r.done) break;
    size += r.value.length;
    if (size > max) {
      void reader.cancel().catch(() => {});
      throw tooBig();
    }
    chunks.push(r.value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
