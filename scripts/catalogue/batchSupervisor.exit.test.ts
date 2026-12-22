import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PersistentPhotoWorker } from './batchSupervisor';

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
      await new Promise(resolve => setTimeout(resolve, 50));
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
