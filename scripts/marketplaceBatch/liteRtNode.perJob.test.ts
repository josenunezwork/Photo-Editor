import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { methodRunObjectModelProcesses, runMethodFiles } from '../catalogue/methodRun';
import * as methodRecurringCaptions from '../catalogue/methodRecurringCaptions';
import * as methodWorker from '../catalogue/methodWorker';
import { executeMethodWork } from '../catalogue/methodWorker';
import { applyLiteRtThreadsForWorkers, liteRtNodeThreadsForWorkers } from './liteRtNode';

afterEach(() => vi.unstubAllEnvs());

it('splits the cores across the workers, capped at 8 and floored at 1', () => {
  expect([1, 2, 3, 4, 8, 18, 40].map(workers => liteRtNodeThreadsForWorkers(workers, {}, 18))).toEqual([8, 8, 6, 4, 2, 1, 1]);
  expect(liteRtNodeThreadsForWorkers(1, {}, 4)).toBe(4);
  expect(liteRtNodeThreadsForWorkers(0, {}, 2)).toBe(2);
});

it('never overrides a value the person set, including off and 0', () => {
  for (const value of ['off', '0', '3', 'many']) expect(liteRtNodeThreadsForWorkers(1, { GIMPSHOP_OBJECT_MODEL_THREADS: value }, 18)).toBeUndefined();
  const env: NodeJS.ProcessEnv = { GIMPSHOP_OBJECT_MODEL_THREADS: 'off' };
  applyLiteRtThreadsForWorkers(1, env, 18)();
  expect(env.GIMPSHOP_OBJECT_MODEL_THREADS).toBe('off');
});

it('sets the variable for forked workers and restores the earlier state', () => {
  const env: NodeJS.ProcessEnv = {};
  const restore = applyLiteRtThreadsForWorkers(2, env, 18);
  expect(env.GIMPSHOP_OBJECT_MODEL_THREADS).toBe('8');
  restore();
  expect('GIMPSHOP_OBJECT_MODEL_THREADS' in env).toBe(false);
  const blank: NodeJS.ProcessEnv = { GIMPSHOP_OBJECT_MODEL_THREADS: ' ' };
  applyLiteRtThreadsForWorkers(9, blank, 18)();
  expect(blank.GIMPSHOP_OBJECT_MODEL_THREADS).toBe(' ');
});

it('splits the cores across the processes that run the object model, one per shared group', () => {
  expect([1, 2, 4, 5, 8].map(workers => methodRunObjectModelProcesses(workers, false))).toEqual([1, 2, 4, 5, 8]);
  expect([2, 4, 5, 8].map(workers => methodRunObjectModelProcesses(workers, true))).toEqual([1, 1, 2, 2]);
  expect([2, 4, 8].map(workers => liteRtNodeThreadsForWorkers(methodRunObjectModelProcesses(workers, true), {}, 18))).toEqual([8, 8, 8]);
});

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

/** Runs `runMethodFiles` on forked-worker slots (faked in process) and records the thread setting each worker inherits. */
async function threadsSeenByWorkers(jobs: number) {
  const root = await mkdtemp(join(tmpdir(), 'threads-per-job-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  const source = localMethodPixels(), bytes = encodeRgba8Png({ ...source, data: source.rgba });
  for (let i = 0; i < jobs; i++) await writeFile(join(input, `${i}.png`), bytes);
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(root, 'engine.json'));
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  const noBrowser = () => Promise.reject(new Error('These photos decode without a browser.'));
  const seen: (string | undefined)[] = [];
  vi.spyOn(methodWorker, 'methodWorkerCount').mockReturnValue(jobs);
  vi.spyOn(methodWorker, 'createMethodWorker').mockImplementation(() => {
    seen.push(process.env.GIMPSHOP_OBJECT_MODEL_THREADS);
    return {
      prepare: photo => methodWorker.prepareMethodSetPhoto(photo, noBrowser),
      caption: photo => methodRecurringCaptions.measureCaptionPhoto(photo, noBrowser),
      execute: (photo, context) => executeMethodWork({ ...context.run, ...photo }),
      close: async () => {},
    };
  });
  const receipt = await runMethodFiles({ method: await localMethodFixture(), input, out: join(root, 'out'), jobs });
  expect(receipt).toMatchObject({ count: jobs });
  return { seen, after: process.env.GIMPSHOP_OBJECT_MODEL_THREADS };
}

it.each([1, 2, 4])('the method run sizes the object-model threads for %i forked workers and restores the variable', async jobs => {
  vi.stubEnv('GIMPSHOP_OBJECT_MODEL_THREADS', undefined);
  const { seen, after } = await threadsSeenByWorkers(jobs);
  expect(seen).toEqual(Array(jobs).fill(String(liteRtNodeThreadsForWorkers(jobs, {}))));
  expect(after).toBeUndefined();
}, 60_000);

it('the method run keeps an explicit thread setting, including off', async () => {
  vi.stubEnv('GIMPSHOP_OBJECT_MODEL_THREADS', 'off');
  expect(await threadsSeenByWorkers(2)).toEqual({ seen: ['off', 'off'], after: 'off' });
  vi.stubEnv('GIMPSHOP_OBJECT_MODEL_THREADS', '3');
  expect(await threadsSeenByWorkers(1)).toEqual({ seen: ['3'], after: '3' });
}, 60_000);
