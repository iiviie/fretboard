import { describe, expect, it } from 'vitest';
import { pythonCommand, run } from './audio';
import { scriptCommand, toolEnv } from './proc';

describe('what the server starts other programs with', () => {
  it('never a secret from its own environment', async () => {
    const env = { PATH: '/bin', HOME: '/h', FRETBOARD_CACHE: 'c', FRETBOARD_RUNNER_TOKEN: 't', GITHUB_TOKEN: 't', AWS_SECRET_ACCESS_KEY: 't', SOME_API_KEY: 't', DB_PASSWORD: 't', TOKENIZERS_PARALLELISM: 'false', KEYBOARD: 'uk' };
    expect(toolEnv({ X: '1' }, env)).toEqual({ PATH: '/bin', HOME: '/h', FRETBOARD_CACHE: 'c', TOKENIZERS_PARALLELISM: 'false', KEYBOARD: 'uk', X: '1' });
    process.env.FRETBOARD_RUNNER_TOKEN = 'must-not-be-seen';
    try {
      expect(await run('env', [])).not.toMatch(/must-not-be-seen|RUNNER_TOKEN/);
    } finally {
      delete process.env.FRETBOARD_RUNNER_TOKEN;
    }
  });

  it('Python through uv, or the baked one where there is one', () => {
    expect(pythonCommand('audio', ['scripts/sync.py'], {})).toMatchObject({ cmd: 'uv' });
    expect(pythonCommand('audio', ['scripts/sync.py'], {}).args.at(-1)).toBe('scripts/sync.py');
    expect(pythonCommand('audio', ['scripts/sync.py'], { FRETBOARD_PYTHON: '/opt/audio/bin/python' })).toEqual({ cmd: '/opt/audio/bin/python', args: ['scripts/sync.py'] });
    // Demucs' own environment is another one: the baked aligner's never stands in for it.
    expect(pythonCommand('demucs', ['x.py'], { FRETBOARD_PYTHON: '/opt/audio/bin/python' }).cmd).toBe('uv');
  });

  it('its own scripts through vite-node, or their bundles where they were bundled', () => {
    expect(scriptCommand('server/songs/worker.ts', ['ab'], {}).args.slice(-2)).toEqual(['server/songs/worker.ts', 'ab']);
    expect(scriptCommand('scripts/song.ts', ['x'], { FRETBOARD_BUNDLES: '/app/js', FRETBOARD_NODE: '/usr/local/bin/node' })).toEqual({ cmd: '/usr/local/bin/node', args: ['/app/js/song.mjs', 'x'] });
  });

  it('says why a program was stopped, not the last thing it happened to print', async () => {
    await expect(run('sh', ['-c', 'echo "all is well" >&2; kill -9 $$'])).rejects.toThrow('sh failed: stopped by the system: out of memory');
    await expect(run('sh', ['-c', 'echo "all is well" >&2; exec sleep 5'], undefined, 100)).rejects.toThrow(/^sh failed: it took longer than/);
    await expect(run('sh', ['-c', 'echo "ValueError: no" >&2; exit 1'])).rejects.toThrow('sh failed: ValueError: no');
  });
});
