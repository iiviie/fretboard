/** The files the browser asks for are those docs/deploy.md has somebody put online: one that differs would be refused by every visitor's browser. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { NETS } from './models';

it('docs/deploy.md names the very files that are asked for', () => {
  const told = [...readFileSync('docs/deploy.md', 'utf8').matchAll(/\| `(\w+\.half\.onnx)` \| (\d+) \| `([0-9a-f]{64})` \|/g)].map(([, file, bytes, sha256]) => ({ file, bytes: Number(bytes), sha256 }));
  const by = (a: { file: string }, b: { file: string }) => a.file.localeCompare(b.file);
  expect(told.sort(by)).toEqual(Object.values(NETS.half).sort(by));
});
