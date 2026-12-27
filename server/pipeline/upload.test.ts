/** A visitor's own file, when it turns out that it can't be read. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { plainError } from '../songs/common';

const dir = mkdtempSync(join(tmpdir(), 'upload-'));
afterAll(() => {
  delete process.env.FRETBOARD_CACHE;
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

it('a damaged one is said to be damaged; ffmpeg’s own words are for the log', async () => {
  process.env.FRETBOARD_CACHE = join(dir, 'cache');
  vi.resetModules();
  const { ingestRequesterAudio } = await import('./recording');
  const said = vi.spyOn(console, 'error').mockImplementation(() => {});
  writeFileSync(join(dir, 'take.m4a'), 'a header, and then nothing');
  const e = await ingestRequesterAudio('a-b', join(dir, 'take.m4a')).catch((x) => x);
  expect(plainError(e)).toBe('that file is damaged and can’t be read to its end · try another');
  expect(said.mock.calls.join()).toMatch(/^ffmpeg failed: /);
});
