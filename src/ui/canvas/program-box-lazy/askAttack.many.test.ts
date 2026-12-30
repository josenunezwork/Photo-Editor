/** Attacks of lane askattack (29 December 2026): many files with a few bad ones among them. Red until mended. */
import { expect, it } from 'vitest';

import { ProgramBoxError } from '@/lib/automation/programBox/programBox';

import { leavingOutUnread } from './programBoxResults';

const names = Array.from({ length: 400 }, (_, at) => `photo-${String(at)}.jpg`), bad = new Set(names.filter((_, at) => at % 40 === 39));

// Each damaged photo starts the whole program again from the first one: ten among 400 are 2,200 photos read instead of 400.
it('does not start all over again for each photo that cannot be read', async () => {
  const unread = new Set<string>();
  let reads = 0;
  const done = await leavingOutUnread(names, unread, async (some) => {
    for (const name of some) { reads += 1; if (bad.has(name)) { unread.add(name); throw new ProgramBoxError('program', `“${name}” cannot be read`); } }
    return Promise.resolve(some.length);
  });
  expect(done).toBe(390);
  expect(reads).toBeLessThanOrEqual(2 * names.length);
});

// The bytes of a cut-off Photoshop file can be read, so it is no “unread” one: the program stops at it, and the other 399 get nothing.
it('leaves out a damaged Photoshop file as it does a damaged photo', async () => {
  const unread = new Set<string>(), files = names.map(name => name.replace('.jpg', '.psd'));
  const run = async (some: readonly string[]): Promise<number> => { if (some.includes('photo-7.psd')) throw new ProgramBoxError('program', 'This Photoshop file is damaged or cut off.', 3); return Promise.resolve(some.length); };
  await expect(leavingOutUnread(files, unread, run)).resolves.toBe(399);
});
