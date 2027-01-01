/** The disk of the Mac beside a cell that fills it, with a disk that only says so. Skipped, or failing, as pyDesk.test.ts is. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import { startKernel, takesLastRoom } from './kernelProcess';
import { canTestDesk } from './lockedPython';

const disk = vi.hoisted(() => ({ freeMb: 100_000, onAsk: () => undefined as void }));
vi.mock('node:fs/promises', async (real) => ({ ...await real<object>(), statfs: () => { disk.onAsk(); return Promise.resolve({ bavail: disk.freeMb, bsize: 1024 ** 2 }); } }));

it('stops only who takes much of the last room', () => {
  // A small stick that is nearly full, a Mac that was full before, a set of layered files on a large disk, and a disk that others fill slowly.
  expect([[30, 1], [1500, 700], [400_000, 340_000], [2400, 1900]].map(([before, now]) => takesLastRoom(before!, now!))).toEqual([false, false, false, false]);
  expect(takesLastRoom(9000, 1900)).toBe(true);
});

it.runIf(canTestDesk())('stops a cell that leaves the Mac no room', async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'py-room-')));
  mkdirSync(join(at, 'work/.tmp'), { recursive: true });
  const kernel = await startKernel(at);
  try {
    const over = kernel.run(1, 'while True: pass', { ms: 4000, mb: 6000 }, () => Promise.reject(new Error('Not asked here.')));
    disk.freeMb = 500;
    expect((await over).stopped).toBe('disk');
  } finally { await kernel.close(); rmSync(at, { recursive: true, force: true }); }
});

it.runIf(canTestDesk())('starts no Python where Stop came while the disk was asked', async () => {
  const halt = new AbortController(), at = realpathSync(mkdtempSync(join(tmpdir(), 'py-room-')));
  mkdirSync(join(at, 'work/.tmp'), { recursive: true });
  disk.onAsk = () => { halt.abort(new Error('Stop was pressed.')); };
  try { await expect(startKernel(at, undefined, halt.signal).then((kernel) => kernel.close())).rejects.toThrow('Stop was pressed.'); } finally { disk.onAsk = () => undefined; rmSync(at, { recursive: true, force: true }); }
});

it.runIf(canTestDesk())('counts a Python as over from the moment it is ended', async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'py-room-')));
  mkdirSync(join(at, 'work/.tmp'), { recursive: true });
  const kernel = await startKernel(at);
  const closed = kernel.close();
  try { expect(kernel.isOver()).toBe(true); } finally { await closed; rmSync(at, { recursive: true, force: true }); }
});
