import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, it, afterAll, beforeAll, vi } from 'vitest';
import { PersistentPhotoWorker, superviseBatch } from './batchSupervisor';
import { describe } from 'vitest';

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

describe('batchSupervisor.disconnect', () => {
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
});

describe('batchSupervisor.exit', () => {
// Synthetic workers only. 'orphan' leaves a grandchild holding stderr (as an esbuild service would), drops the IPC
// channel, then dies by SIGKILL mid-photo: Node emits 'exit' at once but 'close' only when the grandchild ends.
const WORKER = `
  import { spawn } from 'node:child_process';
  import { writeFileSync } from 'node:fs';
  process.on('message', ({ work }) => {
    if (work.kind === 'orphan') {
      const grandchild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: ['ignore', 'ignore', 'inherit'] });
      writeFileSync(work.pidFile, String(grandchild.pid));
      process.removeAllListeners('disconnect');
      setImmediate(() => { process.disconnect(); setTimeout(() => process.kill(process.pid, 'SIGKILL'), 20); });
      return;
    }
    process.send({ result: { photo: work.photo, pid: process.pid } });
    if (work.kind === 'send-then-exit') process.exit(0);
  });
  process.on('disconnect', () => process.exit(0));
`;

type Work = { kind: 'ok' | 'send-then-exit' | 'orphan'; photo: string; pidFile?: string };
let root = '';
const grandchildren: number[] = [];

beforeAll(async () => {
  await mkdir('.tmp', { recursive: true });
  root = await mkdtemp(resolve('.tmp/batch-worker-exit-'));
  await writeFile(join(root, 'worker.mjs'), WORKER);
});

afterAll(async () => {
  for (const pid of grandchildren) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  await rm(root, { recursive: true, force: true });
});

async function orphanRound(worker: PersistentPhotoWorker<Work, { photo: string; pid: number }>, round: number) {
  const pidFile = join(root, 'grandchild-' + round + '.pid');
  await worker.request({ kind: 'ok', photo: 'warm' + round }); // time the death, not the worker's start-up
  const started = performance.now();
  const error = await worker.request({ kind: 'orphan', photo: 'p' + round, pidFile }).then(() => undefined, (e: unknown) => e);
  const elapsed = performance.now() - started;
  grandchildren.push(Number(await readFile(pidFile, 'utf8')));
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain('Image worker exited (SIGKILL)');
  expect(elapsed).toBeLessThan(1000);
}

it('rejects the pending photo within 1 s, naming the signal, when a disconnected worker dies and close never comes', async () => {
  const worker = new PersistentPhotoWorker<Work, { photo: string; pid: number }>('test-photo', 10_000, join(root, 'worker.mjs'));
  try {
    await orphanRound(worker, 0);
    expect(worker.deathCount).toBe(1);
    // The next photo gets a fresh worker; the dead one's late 'close' cannot touch it.
    await expect(worker.request({ kind: 'ok', photo: 'next' })).resolves.toMatchObject({ photo: 'next' });
  } finally { await worker.close(); }
}, 20_000);
});
