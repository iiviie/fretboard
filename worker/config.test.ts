import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { READER_CRON } from './reader';
import * as worker from './index';

/** The two configs, read as JSON with comments. */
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
