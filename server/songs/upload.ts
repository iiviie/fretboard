/**
 * An audio file dropped on the request form (POST /api/songs/uploads, the raw bytes as the body).
 * Streamed to .cache/uploads/ under a random name, at most UPLOAD.maxBytes; then ffprobe must find
 * an audio stream 20 s – 20 min long, or it is deleted and refused. Kept as <sha256>.<container>,
 * so the name a person gave is only ever text (a sidecar <sha256>.json), never part of a path.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { run } from '../audio';
import { displayName, UPLOADS } from './common';

export const UPLOAD = { maxBytes: 60 * 1024 * 1024, minSec: 20, maxSec: 20 * 60 } as const;

export class UploadError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** ffprobe's answer → the container's file extension and the length, or why it isn't usable audio. Pure. */
export function judgeProbe(p: { streams?: { codec_type?: string }[]; format?: { format_name?: string; duration?: string } }): { ok: true; ext: string; durationSec: number } | { ok: false; why: string } {
  if (!p.streams?.some((s) => s.codec_type === 'audio')) return { ok: false, why: 'that file has no audio in it' };
  const d = Number(p.format?.duration);
  if (!Number.isFinite(d) || d <= 0) return { ok: false, why: 'the length of that file can’t be read' };
  if (d < UPLOAD.minSec) return { ok: false, why: `that recording is only ${Math.round(d)} s long; a whole song is needed` };
  if (d > UPLOAD.maxSec) return { ok: false, why: `that file is ${Math.round(d / 60)} min long; at most ${UPLOAD.maxSec / 60} min` };
  const f = p.format?.format_name ?? '';
  const ext = /mp3/.test(f) ? 'mp3' : /mp4|m4a|mov/.test(f) ? 'm4a' : /wav/.test(f) ? 'wav' : /flac/.test(f) ? 'flac' : /ogg/.test(f) ? 'ogg' : /webm|matroska/.test(f) ? 'webm' : /aiff/.test(f) ? 'aiff' : 'audio';
  return { ok: true, ext, durationSec: Math.round(d * 10) / 10 };
}

export async function receiveUpload(req: IncomingMessage, rawName: string | undefined): Promise<{ upload: string; name: string; durationSec: number }> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > UPLOAD.maxBytes) throw new UploadError(413, `that file is over ${UPLOAD.maxBytes / 1024 / 1024} MB`);
  mkdirSync(UPLOADS, { recursive: true });
  const part = join(UPLOADS, `${randomBytes(8).toString('hex')}.part`);
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    await new Promise<void>((ok, fail) => {
      const out = createWriteStream(part);
      let stopped = false;
      const stop = (e: Error) => {
        if (stopped) return;
        stopped = true;
        req.unpipe(out);
        out.destroy();
        req.resume(); // drain what's still coming so the answer can be read
        fail(e);
      };
      req.on('data', (d: Buffer) => {
        bytes += d.length;
        if (bytes > UPLOAD.maxBytes) return stop(new UploadError(413, `that file is over ${UPLOAD.maxBytes / 1024 / 1024} MB`));
        hash.update(d);
      });
      req.on('error', stop);
      out.on('error', stop);
      out.on('finish', () => !stopped && ok());
      req.pipe(out);
    });
    if (bytes === 0) throw new UploadError(400, 'the file was empty');
    let probe: unknown;
    try {
      probe = JSON.parse(await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=format_name,duration', '-of', 'json', part], undefined, 60_000));
    } catch {
      throw new UploadError(415, 'that file isn’t audio this server can read');
    }
    const j = judgeProbe(probe as Parameters<typeof judgeProbe>[0]);
    if (!j.ok) throw new UploadError(415, j.why);
    const sha = hash.digest('hex');
    const file = join(UPLOADS, `${sha}.${j.ext}`);
    if (existsSync(file)) rmSync(part, { force: true });
    else renameSync(part, file);
    const name = displayName(rawName);
    writeFileSync(join(UPLOADS, `${sha}.json`), JSON.stringify({ name, durationSec: j.durationSec, bytes }));
    return { upload: sha, name, durationSec: j.durationSec };
  } finally {
    rmSync(part, { force: true });
  }
}
