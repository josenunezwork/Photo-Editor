/** How long the desk waits for SAM, when it asks again, and that Stop ends it. The models section of the app is the real one; its child is played by a stand-in. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import type { ModelChildLike, ModelsDeps } from '../../src/sections/models';
import { finderByWordsHere, type FinderByWords } from './shellModels';

/** `children`: what the next ones do, one after the other: after how many milliseconds each is ready, or that it ends at once. `load`: how many programs want to run on ten cores. */
const now = vi.hoisted(() => ({ children: [] as (number | 'ends')[], answersAfter: 10, started: 0, ended: 0, load: 1 }));
function child(): ModelChildLike {
  const on: Record<string, ((...said: never[]) => void)[]> = {}, all = (what: string, ...said: unknown[]): void => { for (const hear of on[what] ?? []) (hear as (...given: unknown[]) => void)(...said); }, does = now.children.shift() ?? 'ends';
  const say = (value: object): void => { all('data', Buffer.from(`${JSON.stringify(value)}\n`)); }, hear = (what: string, listen: (...said: never[]) => void): void => { (on[what] ??= []).push(listen); }, after = (ms: number, work: () => void): void => { if (Number.isFinite(ms)) setTimeout(work, ms); };
  const end = (...how: readonly unknown[]): void => { after(1, () => { now.ended += 1; all('exit', ...how); }); };
  now.started += 1;
  if (does === 'ends') end(1, null); else after(does, () => { say({ kind: 'ready' }); });
  return {
    stdin: { write: (line) => { const { requestId, source: { height, sha256, width } } = JSON.parse(String(line)) as { requestId: string; source: { width: number; height: number; sha256: string } }; after(now.answersAfter, () => { say({ requestId, sourceSha256: sha256, width, height, masks: [{ alpha8Base64: Buffer.alloc(width * height, 255).toString('base64'), score: 0.9 }] }); }); return true; }, end: () => undefined, on: () => undefined },
    stdout: { on: hear }, on: hear, kill: () => { end(null, 'SIGTERM'); return true; },
  };
}
vi.mock('node:os', async (original) => ({ ...await original<typeof import('node:os')>(), availableParallelism: () => 10, loadavg: () => [now.load, 0, 0] }));
vi.mock('../../src/sections/models', async (original) => {
  const own = await original<typeof import('../../src/sections/models')>();
  return { ...own, nodeDeps: (context: Parameters<typeof own.nodeDeps>[0]): ModelsDeps => ({ ...own.nodeDeps(context), platform: 'darwin', isFile: () => true, isDirectory: () => true, verifySam31: () => true, spawn: child }) };
});

const PART: Pixels = { width: 4, height: 2, data: new Uint8ClampedArray(32) }, MINUTE = 60_000, never = new AbortController().signal;
const setUp = JSON.stringify({ engineRepo: '/app', modelsPython: '/python', sam31Checkpoint: '/sam.pt', sam31CodeRoot: '/sam' });
let finder: FinderByWords;
beforeEach(async () => { vi.useFakeTimers(); Object.assign(now, { children: [], answersAfter: 10, started: 0, ended: 0, load: 1 }); finder = (await finderByWordsHere('/nowhere', () => Promise.resolve(setUp)))!; });
afterEach(async () => { finder.close(); await vi.advanceTimersByTimeAsync(10); vi.useRealTimers(); });
/** Whether an outline came, or why none did, and after how many seconds. */
async function ask(signal = never): Promise<readonly [boolean | string, number]> {
  const from = performance.now();
  let said: readonly [boolean | string, number] | undefined;
  const tell = (what: boolean | string): void => { said = [what, Math.round((performance.now() - from) / 1000)]; };
  void finder.sam.byName(PART, 'mug', signal).then((finds) => { tell(finds !== null); }, (error: unknown) => { tell((error as Error).message); });
  for (let n = 0; n < 300 && !said; n += 1) await vi.advanceTimersByTimeAsync(1000);
  return said!;
}

it('waits longer for a model that is slow to start where the Mac is crowded', async () => {
  Object.assign(now, { children: [2 * MINUTE], load: 20 });
  expect(await ask()).toEqual([true, 120]);
  expect(await ask()).toEqual([true, 0]);
  expect(now.started).toBe(1);
});

it('asks once more where it broke off, and is silent only where it breaks off again', async () => {
  now.children = ['ends', 1000];
  expect([await ask(), now.started]).toEqual([[true, 1], 2]);
});

it('is asked the next time as before after it broke off twice', async () => {
  now.children = ['ends', 'ends', 0];
  expect([await ask(), now.started]).toEqual([[false, 0], 2]);
  expect([await ask(), now.started]).toEqual([[true, 0], 3]);
});

it.each([['quiet', 1, 90], ['crowded', 1000, 180]])('gives up what does not start at all, does not wait for it again at once, and asks it again after some minutes: on a %s Mac', async (_, load, seconds) => {
  Object.assign(now, { children: [Infinity, 0], load });
  expect(await ask()).toEqual([false, seconds]);
  expect([await ask(), now.started]).toEqual([[false, 0], 1]);
  await vi.advanceTimersByTimeAsync(8 * MINUTE);
  expect([await ask(), now.started]).toEqual([[true, 0], 2]);
});

it.each([['starts', Infinity, 10], ['works', 0, Infinity]])('ends at Stop while it %s, starts no other one for that, and is there again for the next question', async (_, ready, answersAfter) => {
  Object.assign(now, { children: [ready, 0], answersAfter });
  const halt = new AbortController();
  setTimeout(() => { halt.abort(new Error('Stop was pressed.')); }, 5000);
  expect(await ask(halt.signal)).toEqual(['Stop was pressed.', 5]);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect([now.started, now.ended]).toEqual([1, 1]);
  now.answersAfter = 10;
  expect([await ask(), now.started]).toEqual([[true, 0], 2]);
});
