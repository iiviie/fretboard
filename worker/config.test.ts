import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { READER_CRON } from './reader';
import * as worker from './index';
import * as maker from './maker';
import { pendingMigrations } from './migrated';

/** The configs, read as JSON with comments. */
function config(name: string): Record<string, any> {
  const { config, error } = ts.parseConfigFileTextToJson(name, readFileSync(join(import.meta.dirname, '..', name), 'utf8'));
  expect(error).toBeUndefined();
  return config;
}

describe('the two deploys', () => {
  const free = config('wrangler.jsonc');
  const paid = config('wrangler.video.jsonc');
  const VIDEO_VARS = ['ALLOW_VIDEOS', 'VIDEO_BUDGET_USD', 'VIDEO_READERS', 'READER_VCPU', 'READER_MEM_MIB', 'READER_DISK_MB'];

  it('the free one has nothing a free account can’t have, and takes no videos', () => {
    for (const k of ['containers', 'durable_objects', 'exports', 'migrations']) expect(free).not.toHaveProperty(k);
    for (const k of VIDEO_VARS) expect(free.vars).not.toHaveProperty(k);
    expect(free.triggers.crons).not.toContain(READER_CRON);
  });
  it('are the same but for the reader', () => {
    const { containers, durable_objects, exports: classes, triggers, vars, ...rest } = paid;
    const { triggers: freeTriggers, vars: freeVars, ...freeRest } = free;
    expect(rest).toEqual(freeRest);
    expect(Object.fromEntries(Object.entries(vars).filter(([k]) => !VIDEO_VARS.includes(k)))).toEqual(freeVars);
    expect(triggers.crons).toEqual([...freeTriggers.crons, READER_CRON]);
    // The class it names is one the Worker has, with the image worker/reader.ts asks for.
    expect(worker).toHaveProperty(containers[0].class_name);
    expect(containers[0]).toMatchObject({ scheduling_policy: 'durable_object', images: { reader: {} } });
    expect(durable_objects.bindings).toEqual([{ name: 'READER', class_name: containers[0].class_name }]);
    expect(classes).toEqual({ [containers[0].class_name]: { type: 'durable-object', storage: 'sqlite' } });
  });
});

describe('the songs’ starter', () => {
  const site = config('wrangler.jsonc');
  const songs = config('wrangler.songs.jsonc');

  it('is a Worker of its own on the site’s database, that nobody can call', () => {
    expect(songs.name).not.toBe(site.name);
    expect(songs.d1_databases).toEqual(site.d1_databases);
    expect(songs.vars.APP_ORIGIN).toBe(site.vars.APP_ORIGIN);
    expect(songs).toMatchObject({ main: 'worker/maker.ts', workers_dev: false, preview_urls: false });
    for (const k of ['routes', 'assets', 'r2_buckets']) expect(songs).not.toHaveProperty(k);
  });
  it('names the class and the image worker/maker.ts asks for, looks every minute, and says every limit it has', () => {
    const [c] = songs.containers;
    expect(maker).toHaveProperty(c.class_name);
    expect(c).toMatchObject({ scheduling_policy: 'durable_object', images: { songs: {} } });
    expect(songs.durable_objects.bindings).toEqual([{ name: 'MAKER', class_name: c.class_name }]);
    expect(songs.exports).toEqual({ [c.class_name]: { type: 'durable-object', storage: 'sqlite' } });
    expect(songs.triggers.crons).toEqual(['* * * * *']);
    for (const k of ['SONG_BUDGET_USD', 'SONG_BOXES', 'SONG_VCPU', 'SONG_MEM_MIB', 'SONG_DISK_MB', 'SONG_THREADS', 'SONG_MAX_MIN']) expect(Number(songs.vars[k]), k).toBeGreaterThan(0);
  });
});

describe('a deploy', () => {
  it('stops when the database lacks a migration', () => {
    const { scripts } = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as { scripts: Record<string, string> };
    for (const k of ['cf:deploy', 'cf:deploy:video', 'cf:deploy:songs']) expect(scripts[k], k).toMatch(/^npm run cf:migrated && /);
    // As wrangler 4.166 says it.
    expect(pendingMigrations('Resource location: remote\n\n✅ No migrations to apply!\n')).toEqual([]);
    expect(pendingMigrations('Resource location: remote\n\nMigrations to be applied:\n┌──────────────────┐\n│ Name             │\n├──────────────────┤\n│ 0003_videos.sql  │\n├──────────────────┤\n│ 0004_recipes.sql │\n└──────────────────┘\n')).toEqual(['0003_videos.sql', '0004_recipes.sql']);
    expect(pendingMigrations('You are not authenticated.')).toBeNull();
  });
});
