import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { PersistentPhotoWorker, superviseBatch } from './batchSupervisor';

it('kills a hung image worker, quarantines a crash, and starts another worker for the next photo', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-worker-'));
  const script = join(root, 'worker.mjs');
  await writeFile(script, `
    process.on('message', ({ work }) => {
      if (work === 'hang') { for (;;) {} }
      if (work === 'crash') process.exit(13);
      process.send({ result: { photo: work, pid: process.pid } });
    });
    process.on('disconnect', () => process.exit(0));
  `);
  const worker = new PersistentPhotoWorker<string, { photo: string; pid: number }>('test-photo', 5000, script);
  try {
    const first = await worker.request('first');
    expect(first.photo).toBe('first');
    await expect(worker.request('hang')).rejects.toThrow('timed out');
    expect(() => process.kill(first.pid, 0)).toThrow(/ESRCH/u);
    const second = await worker.request('second');
    expect(second.pid).not.toBe(first.pid);
    await expect(worker.request('crash')).rejects.toThrow('exited (13)');
    const third = await worker.request('third');
    expect(third).toMatchObject({ photo: 'third' });
    expect(third.pid).not.toBe(second.pid);
  } finally {
    await worker.close();
    await rm(root, { recursive: true, force: true });
  }
}, 35_000);

it('keeps concurrent work bounded and retains input order after a photo failure', async () => {
  let inFlight = 0, maxInFlight = 0;
  const results = await superviseBatch([0, 1, 2, 3], 2, async value => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise(resolve => setImmediate(resolve));
    inFlight--;
    return value === 1 ? 'failed' : value;
  });
  expect(results).toEqual([0, 'failed', 2, 3]);
  expect(maxInFlight).toBe(2);
});

it('shuts a worker down on exit, not on a close event Node never sends after disconnect', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-worker-close-'));
  const script = (delayMs: number) => `
    process.on('message', ({ work }) => process.send({ result: { photo: work, pid: process.pid } }));
    process.on('disconnect', () => setTimeout(() => process.exit(0), ${delayMs}));
  `;
  await writeFile(join(root, 'prompt.mjs'), script(50));
  await writeFile(join(root, 'slow.mjs'), script(60_000));
  try {
    // One still busy at the deadline is killed, and close() settles once it has exited (it used to wait forever).
    const slow = new PersistentPhotoWorker<string, { pid: number }>('test-photo', 5000, join(root, 'slow.mjs'));
    const { pid } = await slow.request('first');
    await slow.close();
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/u);
    // A worker that exits promptly is done as soon as it exits, not after the 5 s shutdown deadline.
    const prompt = new PersistentPhotoWorker<string, { pid: number }>('test-photo', 5000, join(root, 'prompt.mjs'));
    await prompt.request('first');
    const started = performance.now();
    await prompt.close();
    expect(performance.now() - started).toBeLessThan(3000);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
