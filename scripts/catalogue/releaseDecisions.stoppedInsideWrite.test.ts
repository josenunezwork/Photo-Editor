import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, vi } from 'vitest';
import { countWritesWith, roots, STOPPED_INSIDE, testStoppedWrites } from './releaseDecisions.changingRelease.testkit';

const writes = vi.hoisted(() => ({ at: Infinity, inside: false, done: 0, async through<T>(write: () => Promise<T>, half: () => Promise<unknown>): Promise<T> {
  if (writes.done >= writes.at) throw new Error('killed');
  if (writes.inside && writes.done + 1 === writes.at) { writes.done++; await half(); throw new Error('killed'); }
  const result = await write();
  if (++writes.done >= writes.at) throw new Error('killed');
  return result;
} }));
vi.mock('./storage', async original => {
  const real = await original<typeof import('./storage')>();
  return { ...real, atomic: (root: string, name: string, value: unknown) => writes.through(() => real.atomic(root, name, value),
    () => writeFile(join(root, `${name}.pending-${randomUUID()}`), real.json(value).slice(0, 9))) };
});
countWritesWith(writes);

afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

describe('a release whose photos change', () => {
  testStoppedWrites(STOPPED_INSIDE);
});
