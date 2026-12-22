import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PersistentPhotoWorker } from './batchSupervisor';

// Synthetic workers only. 'hang' drops its IPC channel mid-photo and stays alive (a timer keeps it running), so neither
// 'exit' nor 'close' comes on its own; 'send-then-disconnect' answers, then drops the channel and stays alive.
const WORKER = `
  process.on('message', ({ work }) => {
    process.send({ received: true });
    if (work.kind === 'ok') { process.send({ result: { photo: work.photo, pid: process.pid } }); return; }
    setInterval(() => {}, 1000);
    if (work.kind === 'send-then-disconnect') process.send({ result: { photo: work.photo, pid: process.pid } }, () => process.disconnect());
    else if (work.kind === 'send-then-stall') process.send({ result: { photo: work.photo, pid: process.pid } }, () => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); // reads nothing more
      process.disconnect();
    });
    else process.disconnect();
  });
  process.on('disconnect', () => { if (!globalThis.stayAlive) process.exit(0); });
  process.on('message', ({ work }) => { if (work.kind !== 'ok') globalThis.stayAlive = true; });
`;

type Work = { kind: 'ok' | 'hang' | 'send-then-disconnect' | 'send-then-stall'; photo: string };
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
    const next = await worker.request({ kind: 'ok', photo: 'after' });
    expect(next.photo).toBe('after');
    expect(next.pid).not.toBe(first.pid);
    expect(alive(first.pid)).toBe(false);
  } finally { await worker.close(); }
}, 20_000);

it('gives a photo the worker never took to a fresh worker, once', async () => {
  const worker = new PersistentPhotoWorker<Work, Result>('test-photo', 30_000, join(root, 'worker.mjs'));
  try {
    // The channel is still open when 'after' is sent, so sending succeeds; the worker drops it without reading.
    const first = await worker.request({ kind: 'send-then-stall', photo: 'kept' });
    const next = await worker.request({ kind: 'ok', photo: 'after' });
    expect(next.photo).toBe('after');
    expect(next.pid).not.toBe(first.pid);
    expect(alive(first.pid)).toBe(false);
  } finally { await worker.close(); }
}, 20_000);

it.each(['ESRCH', 'EPERM'])('takes %s from killing a worker that has just exited as gone, not as a failed photo', async code => {
  const worker = new PersistentPhotoWorker<Work, Result>('test-photo', 30_000, join(root, 'worker.mjs'));
  const kill = process.kill.bind(process);
  let answered = 0;
  const spy = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    kill(pid, signal);
    if (pid < 0) { answered++; throw Object.assign(new Error('kill ' + code), { code }); }
    return true;
  });
  try {
    const first = await worker.request({ kind: 'send-then-disconnect', photo: 'kept' });
    await expect(worker.request({ kind: 'ok', photo: 'after' })).resolves.toMatchObject({ photo: 'after' });
    expect(answered).toBeGreaterThan(0);
    expect(alive(first.pid)).toBe(false);
  } finally { spy.mockRestore(); await worker.close(); }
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
