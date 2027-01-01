/** How long the desk waits for SAM, and when it asks again. The models section of the app is the real one; its child is played by a stand-in. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import type { ModelChildLike, ModelsDeps } from '../../src/sections/models';
import { finderByWordsHere, type FinderByWords } from './shellModels';

/** What the next children do, one after the other: after how many milliseconds each is ready, or that it ends at once. */
const now = vi.hoisted(() => ({ children: [] as (number | 'ends')[], started: 0 }));
function child(): ModelChildLike {
  const on: Record<string, ((...said: never[]) => void)[]> = {}, all = (what: string, ...said: unknown[]): void => { for (const hear of on[what] ?? []) (hear as (...given: unknown[]) => void)(...said); }, does = now.children.shift() ?? 'ends';
  const say = (value: object): void => { all('data', Buffer.from(`${JSON.stringify(value)}\n`)); }, hear = (what: string, listen: (...said: never[]) => void): void => { (on[what] ??= []).push(listen); };
  now.started += 1;
  if (does === 'ends') setTimeout(() => { all('exit', 1, null); }, 1); else if (Number.isFinite(does)) setTimeout(() => { say({ kind: 'ready' }); }, does);
  return {
    stdin: { write: (line) => { const { requestId, source: { height, sha256, width } } = JSON.parse(String(line)) as { requestId: string; source: { width: number; height: number; sha256: string } }; setTimeout(() => { say({ requestId, sourceSha256: sha256, width, height, masks: [{ alpha8Base64: Buffer.alloc(width * height, 255).toString('base64'), score: 0.9 }] }); }, 10); return true; }, end: () => undefined, on: () => undefined },
    stdout: { on: hear }, on: hear, kill: () => { setTimeout(() => { all('exit', null, 'SIGTERM'); }, 1); return true; },
  };
}
vi.mock('../../src/sections/models', async (original) => {
  const own = await original<typeof import('../../src/sections/models')>();
  return { ...own, nodeDeps: (context: Parameters<typeof own.nodeDeps>[0]): ModelsDeps => ({ ...own.nodeDeps(context), platform: 'darwin', isFile: () => true, isDirectory: () => true, verifySam31: () => true, spawn: child }) };
});

const PART: Pixels = { width: 4, height: 2, data: new Uint8ClampedArray(32) }, MINUTE = 60_000, signal = new AbortController().signal;
const setUp = JSON.stringify({ engineRepo: '/app', modelsPython: '/python', sam31Checkpoint: '/sam.pt', sam31CodeRoot: '/sam' });
let finder: FinderByWords;
beforeEach(async () => { vi.useFakeTimers(); Object.assign(now, { children: [], started: 0 }); finder = (await finderByWordsHere('/nowhere', () => Promise.resolve(setUp)))!; });
afterEach(() => { finder.close(); vi.useRealTimers(); });
/** Whether an outline came, and after how many whole minutes. */
async function ask(): Promise<readonly [boolean, number]> {
  const from = performance.now();
  let said: readonly [boolean, number] | undefined;
  void finder.sam.byName(PART, 'mug', signal).then((finds) => { said = [finds !== null, Math.floor((performance.now() - from) / MINUTE)]; });
  for (let n = 0; n < 30 && !said; n += 1) await vi.advanceTimersByTimeAsync(MINUTE);
  return said!;
}

it('waits for a model that is slow to start, as on a crowded Mac', async () => {
  now.children = [3 * MINUTE];
  expect(await ask()).toEqual([true, 3]);
  expect(await ask()).toEqual([true, 0]);
  expect(now.started).toBe(1);
});

it('asks once more where it broke off, and is silent only where it breaks off again', async () => {
  now.children = ['ends', 1000];
  expect([await ask(), now.started]).toEqual([[true, 0], 2]);
});

it('is asked the next time as before after it broke off twice', async () => {
  now.children = ['ends', 'ends', 0];
  expect([await ask(), now.started]).toEqual([[false, 0], 2]);
  expect([await ask(), now.started]).toEqual([[true, 0], 3]);
});

it('gives up what does not start at all, does not wait for it again at once, and asks it again after some minutes', async () => {
  now.children = [Infinity, 0];
  const [isHeard, minutes] = await ask();
  expect([isHeard, minutes >= 4, minutes <= 16]).toEqual([false, true, true]);
  expect([await ask(), now.started]).toEqual([[false, 0], 1]);
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect([await ask(), now.started]).toEqual([[true, 0], 2]);
});
