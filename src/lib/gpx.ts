/**
 * The packing of a Guitar Pro 6 file (.gpx): a small disk of 4 KB blocks ("BCFS") that holds files, among
 * them the score, mostly squeezed bit by bit ("BCFZ"). What comes out is the same score.gpif that a
 * Guitar Pro 7 file has in its zip (src/lib/gpif.ts reads both).
 */
const BLOCK = 4096;
/** Where a file's entry has its name, its size and the list of its blocks; the list ends at a 0 or with its block. */
const NAME = 4;
const SIZE = 0x8c;
const LIST = 0x94;
const MOST = ((BLOCK - LIST) / 4) * BLOCK;

const broken = () => new Error('That file is damaged: it can’t be unpacked.');
const says = (d: Uint8Array, s: string) => [...s].every((c, i) => d[i] === c.charCodeAt(0));

export const isGpx = (d: Uint8Array) => says(d, 'BCFZ') || says(d, 'BCFS');

/**
 * BCFZ, unpacked. After the length it opens to, a stream of bits, highest first: 1, then a 4-bit width and two
 * numbers of that width (lowest bit first), how far back and how many bytes to copy; or 0, then a 2-bit count
 * and that many bytes as they are.
 */
function inflate(d: Uint8Array, max: number): Uint8Array {
  if (d.length < 8) throw broken();
  const want = new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(4, true);
  if (want > max) throw new Error(`That file unpacks to more than ${Math.round(max / 1024 / 1024)} MB.`);
  // Grown as it fills: the length a file claims is not a reason to take the memory.
  let out = new Uint8Array(Math.min(want, d.length * 8));
  let size = 0;
  let at = 64;
  const end = d.length * 8;
  const bit = () => (d[at >> 3] >> (7 - (at++ & 7))) & 1;
  const high = (n: number) => {
    let x = 0;
    for (let i = 0; i < n; i++) x = (x << 1) | bit();
    return x;
  };
  const low = (n: number) => {
    let x = 0;
    for (let i = 0; i < n; i++) x |= bit() << i;
    return x;
  };
  const room = (n: number) => {
    if (size + n <= out.length) return;
    const more = new Uint8Array(Math.min(want, Math.max(size + n, out.length * 2)));
    more.set(out.subarray(0, size));
    out = more;
  };
  while (size < want) {
    if (at + 3 > end) break;
    if (bit()) {
      if (at + 4 > end) break;
      const width = high(4);
      if (at + 2 * width > end) break;
      const back = low(width);
      const n = Math.min(low(width), want - size);
      if (n && (!back || back > size)) throw broken();
      room(n);
      // One byte at a time: a copy may run into what it is writing.
      for (let i = 0; i < n; i++, size++) out[size] = out[size - back];
    } else {
      const n = Math.min(low(2), want - size);
      if (at + 8 * n > end) break;
      room(n);
      for (let i = 0; i < n; i++) out[size++] = high(8);
    }
  }
  // Whatever is missing at the end shows when the score's own blocks are read.
  return out.subarray(0, size);
}

/** The score inside a Guitar Pro 6 file, as the bytes of its XML. */
export function gpifFromGpx(d: Uint8Array, max: number): Uint8Array {
  const disk = says(d, 'BCFZ') ? inflate(d, max) : d;
  if (!says(disk, 'BCFS')) throw broken();
  const body = disk.subarray(4);
  const v = new DataView(body.buffer, body.byteOffset, body.byteLength);
  for (let at = BLOCK; at + LIST <= body.length; at += BLOCK) {
    if (v.getUint32(at, true) !== 2) continue;
    const name = body.subarray(at + NAME, at + SIZE);
    if (!says(name, 'score.gpif') || name[10] !== 0) continue;
    const size = v.getUint32(at + SIZE, true);
    if (size > MOST) throw new Error('That Guitar Pro 6 file is too long to read. Save it as .gp first.');
    const out = new Uint8Array(Math.min(size, body.length));
    let got = 0;
    for (let p = at + LIST; got < size && p + 4 <= Math.min(at + BLOCK, body.length); p += 4) {
      const block = v.getUint32(p, true);
      if (!block) break;
      const part = body.subarray(block * BLOCK, block * BLOCK + Math.min(BLOCK, size - got));
      if (!part.length || got + part.length > out.length) throw broken();
      out.set(part, got);
      got += part.length;
    }
    if (got < size) throw broken();
    return out;
  }
  throw new Error('That file is damaged: there is no score in it.');
}
