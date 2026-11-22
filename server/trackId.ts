/**
 * A song's track id from its artist and title. Runtime-neutral (no files, no processes), so the
 * Cloudflare Worker (worker/) gives a request the same id the local server and pipeline do.
 */
import { createHash } from 'node:crypto';
import { isTrackId } from '../src/lib/stems';

export { isTrackId };

/** Text compared loosely for track ids (never change it: non-Latin ids are hashes of it). */
export const loose = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function slug(artist: string, title: string) {
  return `${artist} ${title}`
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // "Rós" → "ros", not "ro-s"
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

/**
 * A track's id: its slug, or a stable hash of the name when the slug would drop letters or
 * digits (any non-Latin script: "愛 Love" and "恋 Love" must not share "love"). Latin letters,
 * accented or not, keep the slug, so existing ids never change.
 */
export function trackIdFor(artist: string, title: string) {
  const lossy = (x: string) => /[^\p{Script=Latin}0-9]/u.test(x.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ''));
  const s = slug(artist, title);
  return s && isTrackId(s) && !lossy(artist) && !lossy(title) ? s : 't-' + createHash('sha1').update(`${loose(artist)}|${loose(title)}`).digest('hex').slice(0, 12);
}
