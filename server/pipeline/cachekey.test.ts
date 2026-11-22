import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentKeyOf } from '../audio';

describe('cache keys', () => {
  it('name files by their content, never by where they are', async () => {
    const a = mkdtempSync(join(tmpdir(), 'key-a-'));
    const b = mkdtempSync(join(tmpdir(), 'key-b-'));
    writeFileSync(join(a, 'song.m4a'), 'same bytes');
    writeFileSync(join(b, 'song.m4a'), 'same bytes');
    const ka = await contentKeyOf({ kind: 'notes', audio: join(a, 'song.m4a'), notes: [{ t: 0 }] });
    const kb = await contentKeyOf({ kind: 'notes', audio: join(b, 'song.m4a'), notes: [{ t: 0 }] });
    expect(ka).toEqual(kb);
    expect(JSON.stringify(ka)).not.toContain(a);
    writeFileSync(join(b, 'song.m4a'), 'other bytes');
    expect(await contentKeyOf({ audio: join(b, 'song.m4a') })).not.toEqual(await contentKeyOf({ audio: join(a, 'song.m4a') }));
  });
  it('names a stems folder by its Demucs stems only', async () => {
    const d = mkdtempSync(join(tmpdir(), 'key-d-'));
    mkdirSync(join(d, 'x'));
    writeFileSync(join(d, 'vocals.flac'), 'v');
    const before = await contentKeyOf({ dir: d });
    writeFileSync(join(d, 'harmonic.flac'), 'made later');
    expect(await contentKeyOf({ dir: d })).toEqual(before);
    writeFileSync(join(d, 'drums.flac'), 'd');
    expect(await contentKeyOf({ dir: d })).not.toEqual(before);
  });
});

describe('the Demucs lock', () => {
  it('runs one at a time and takes over a lock whose process is gone', async () => {
    const { withDemucsLock } = await import('../audio');
    const lock = join(mkdtempSync(join(tmpdir(), 'lock-')), 'demucs.lock');
    const order: string[] = [];
    const job = (name: string) => withDemucsLock(async () => {
      order.push(`${name} in`);
      await new Promise((r) => setTimeout(r, 30));
      order.push(`${name} out`);
    }, lock, 5);
    await Promise.all([job('a'), job('b')]);
    expect(order).toEqual(['a in', 'a out', 'b in', 'b out']);
    // An owner that is gone: its Demucs (a process group) is killed and the lock taken over.
    const { spawn } = await import('node:child_process');
    const orphan = spawn('sleep', ['30'], { detached: true });
    writeFileSync(lock, JSON.stringify({ pid: 999999, child: orphan.pid, at: Date.now() }));
    const exited = new Promise((r) => orphan.on('exit', r));
    await withDemucsLock(async (child) => {
      child(12345);
      order.push('c');
      expect(JSON.parse(readFileSync(lock, 'utf8'))).toMatchObject({ pid: process.pid, child: 12345 });
    }, lock, 5);
    await exited;
    expect(order.at(-1)).toBe('c');
    expect(existsSync(lock)).toBe(false);
  });
});
