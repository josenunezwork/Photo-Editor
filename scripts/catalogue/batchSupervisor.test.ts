import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, it, afterAll, beforeAll, vi } from 'vitest';
import { BatchStoppedError, PersistentPhotoWorker, superviseBatch, WorkerLosses } from './batchSupervisor';
import { describe } from 'vitest';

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

it('takes EPERM from killing a worker that has just exited as gone, not as a failed photo', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-worker-kill-'));
  // Answers, then drops its channel and stays alive, so the next photo has to kill it first.
  await writeFile(join(root, 'worker.mjs'), `
    process.on('message', ({ work }) => {
      if (work === 'first') setInterval(() => {}, 1000);
      process.send({ result: { photo: work, pid: process.pid } }, () => { if (work === 'first') process.disconnect(); });
    });
    process.on('disconnect', () => { setTimeout(() => process.exit(0), 20_000); });
  `);
  const worker = new PersistentPhotoWorker<string, { photo: string; pid: number }>('test-photo', 30_000, join(root, 'worker.mjs'));
  const kill = process.kill.bind(process);
  let answered = 0;
  const spy = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    kill(pid, signal);
    if (pid < 0) { answered++; throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' }); }
    return true;
  });
  try {
    const first = await worker.request('first');
    const { child } = worker as unknown as { child: { connected: boolean } | undefined };
    await vi.waitFor(() => expect(child?.connected ?? false).toBe(false), { timeout: 10_000 });
    await expect(worker.request('after')).resolves.toMatchObject({ photo: 'after' });
    expect(answered).toBeGreaterThan(0);
    expect(() => kill(first.pid, 0)).toThrow(/ESRCH/u);
  } finally {
    spy.mockRestore();
    await worker.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);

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

/** Stands in for Chromium: its own process group, so killing the worker's group misses it. */
const BROWSER_WORKER = `
  import { spawn } from 'node:child_process';
  import { writeFileSync } from 'node:fs';
  process.on('message', ({ work }) => {
    const browser = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore', detached: true });
    writeFileSync(work.pidFile, String(browser.pid));
    if (work.kind === 'crash') process.kill(process.pid, 'SIGKILL');
  });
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

it.each(['crash', 'hang'])('leaves no browser behind a worker lost to a %s', async kind => {
  await writeFile(join(root, 'browser.mjs'), BROWSER_WORKER);
  const pidFile = join(root, kind + '.pid');
  const worker = new PersistentPhotoWorker<{ kind: string; pidFile: string }, never>('test-photo', 3000, join(root, 'browser.mjs'));
  await expect(worker.request({ kind, pidFile })).rejects.toMatchObject({ kind: kind === 'hang' ? 'timeout' : 'crash' });
  await worker.close();
  const pid = Number(await readFile(pidFile, 'utf8'));
  grandchildren.push(pid);
  await expect.poll(() => { try { process.kill(pid, 0); return 'running'; } catch { return 'gone'; } }).toBe('gone');
}, 20_000);

it('settles a normal close() once and keeps a result sent just before the worker exits', async () => {
  const worker = new PersistentPhotoWorker<Work, { photo: string; pid: number }>('test-photo', 10_000, join(root, 'worker.mjs'));
  try {
    for (let round = 0; round < 10; round++) {
      await expect(worker.request({ kind: 'send-then-exit', photo: 's' + round })).resolves.toMatchObject({ photo: 's' + round });
      // A request that comes before the exit is seen replaces the worker without counting a death.
      await expect.poll(() => worker.deathCount, { timeout: 5000 }).toBe(round + 1);
    }
    expect(worker.deathCount).toBe(10);
    await worker.request({ kind: 'ok', photo: 'last' });
    await worker.close();
    await new Promise(resolve => setTimeout(resolve, 100));
    // exit and close both fired for every worker; each death counted once.
    expect(worker.deathCount).toBe(11);
  } finally { await worker.close(); }
}, 30_000);

it('10 synthetic disconnect-then-die rounds: 0 hangs', async () => {
  const worker = new PersistentPhotoWorker<Work, { photo: string; pid: number }>('test-photo', 10_000, join(root, 'worker.mjs'));
  try {
    for (let round = 1; round <= 10; round++) await orphanRound(worker, round);
    expect(worker.deathCount).toBe(10);
  } finally { await worker.close(); }
}, 60_000);
});
