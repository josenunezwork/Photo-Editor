import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { BatchStoppedError, PersistentPhotoWorker, WorkerLosses } from './batchSupervisor';

// Synthetic workers only. 'hang' drops its IPC channel mid-photo and stays alive (a timer keeps it running), so neither
// 'exit' nor 'close' comes on its own; 'send-then-disconnect' answers, then drops the channel and stays alive.
const WORKER = `
  process.on('message', ({ work }) => {
    if (work.kind === 'ok') { process.send({ result: { photo: work.photo, pid: process.pid } }); return; }
    setInterval(() => {}, 1000);
    if (work.kind === 'send-then-disconnect') process.send({ result: { photo: work.photo, pid: process.pid } }, () => process.disconnect());
    else process.disconnect();
  });
  process.on('disconnect', () => { if (!globalThis.stayAlive) process.exit(0); });
  process.on('message', ({ work }) => { if (work.kind !== 'ok') globalThis.stayAlive = true; });
`;

type Work = { kind: 'ok' | 'hang' | 'send-then-disconnect'; photo: string };
type Result = { photo: string; pid: number };
let root = '';

beforeAll(async () => {
  await mkdir('.tmp', { recursive: true });
  root = await mkdtemp(resolve('.tmp/batch-worker-disconnect-'));
  await writeFile(join(root, 'worker.mjs'), WORKER);
});

afterAll(async () => { await rm(root, { recursive: true, force: true }); });

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function hangRound(worker: PersistentPhotoWorker<Work, Result>, round: number) {
  const { pid } = await worker.request({ kind: 'ok', photo: 'warm' + round }); // time the disconnect, not start-up
  const started = performance.now();
  const error = await worker.request({ kind: 'hang', photo: 'h' + round }).then(() => undefined, (e: unknown) => e);
  const elapsed = performance.now() - started;
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain('after its IPC channel closed mid-photo');
  expect(elapsed).toBeLessThan(1000);
  expect(alive(pid)).toBe(false);
}

it('rejects the pending photo within 1 s, naming the lost channel, and kills a worker that disconnects but stays alive', async () => {
  const worker = new PersistentPhotoWorker<Work, Result>('test-photo', 30_000, join(root, 'worker.mjs'));
  try {
    await hangRound(worker, 0);
    expect(worker.deathCount).toBe(1);
    await expect(worker.request({ kind: 'ok', photo: 'next' })).resolves.toMatchObject({ photo: 'next' });
  } finally { await worker.close(); }
}, 20_000);

it('keeps a result sent just before the worker disconnects, then replaces that worker', async () => {
  const worker = new PersistentPhotoWorker<Work, Result>('test-photo', 30_000, join(root, 'worker.mjs'));
  try {
    const first = await worker.request({ kind: 'send-then-disconnect', photo: 'kept' });
    expect(first.photo).toBe('kept');
    // The result can arrive before the news that the channel closed. The replacement under test starts from that news;
    // a photo sent in the gap is a different case, lost mid-photo.
    const { child } = worker as unknown as { child: { connected: boolean } | undefined };
    await vi.waitFor(() => expect(child?.connected ?? false).toBe(false), { timeout: 10_000 });
    const next = await worker.request({ kind: 'ok', photo: 'after' });
    expect(next.photo).toBe('after');
    expect(next.pid).not.toBe(first.pid);
    expect(alive(first.pid)).toBe(false);
  } finally { await worker.close(); }
}, 20_000);

it('settles a normal close() once without killing the worker', async () => {
  const worker = new PersistentPhotoWorker<Work, Result>('test-photo', 30_000, join(root, 'worker.mjs'));
  await worker.request({ kind: 'ok', photo: 'only' });
  await worker.close();
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(worker.deathCount).toBe(1);
}, 20_000);

it('10 disconnect-and-stay-alive rounds: 0 hangs', async () => {
  const worker = new PersistentPhotoWorker<Work, Result>('test-photo', 30_000, join(root, 'worker.mjs'));
  try {
    for (let round = 1; round <= 10; round++) await hangRound(worker, round);
    expect(worker.deathCount).toBe(10);
  } finally { await worker.close(); }
}, 60_000);

/** Logs every photo it is sent, then: 'poison*' ends the worker, 'flaky*' loses its channel once, anything else answers. */
const LOSSY_WORKER = `
  import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
  const root = import.meta.dirname;
  process.on('message', ({ work }) => {
    appendFileSync(root + '/sent.log', work + '\\n');
    if (work.startsWith('poison')) { console.error('FATAL ERROR: JavaScript heap out of memory'); process.exit(134); }
    const seen = root + '/' + work + '.seen';
    if (work.startsWith('flaky') && !existsSync(seen)) { writeFileSync(seen, ''); process.removeAllListeners('disconnect'); setInterval(() => {}, 1000); process.disconnect(); return; }
    process.send({ result: work });
  });
  process.on('disconnect', () => process.exit(0));
`;

it('retries a lost photo on a fresh worker, sets a poison photo aside, and stops after several poison photos in a row', async () => {
  await writeFile(join(root, 'lossy.mjs'), LOSSY_WORKER);
  const worker = new PersistentPhotoWorker<string, string>('test-photo', 30_000, join(root, 'lossy.mjs'), new WorkerLosses(() => {}, 2, 2));
  try {
    await expect(worker.request('flaky-1', 'flaky-1')).resolves.toBe('flaky-1');
    expect(worker.retryCount).toBe(1);
    await expect(worker.request('poison-1', 'poison-1')).rejects.toMatchObject({ name: 'WorkerLostError', kind: 'out of memory' });
    // An answered photo in between restarts the count, so one bad photo here and there never stops a batch.
    await expect(worker.request('ok-1', 'ok-1')).resolves.toBe('ok-1');
    await expect(worker.request('poison-2', 'poison-2')).rejects.toMatchObject({ name: 'WorkerLostError' });
    await expect(worker.request('poison-3', 'poison-3')).rejects.toThrow('2 photos in a row ended their worker on every try (poison-2, poison-3)');
    await expect(worker.request('ok-2', 'ok-2')).rejects.toBeInstanceOf(BatchStoppedError);
    expect((await readFile(join(root, 'sent.log'), 'utf8')).trim().split('\n')).toEqual([
      'flaky-1', 'flaky-1', ...Array<string>(3).fill('poison-1'), 'ok-1', ...Array<string>(3).fill('poison-2'), ...Array<string>(3).fill('poison-3'),
    ]);
  } finally { await worker.close(); }
}, 60_000);
