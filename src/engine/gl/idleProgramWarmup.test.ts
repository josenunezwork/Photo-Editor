// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdleProgramWarmup } from './idleProgramWarmup';
import type { ProgramCache } from './programCache';

let jobs: Map<number, IdleRequestCallback>;
let next: number;
let warmup: IdleProgramWarmup | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  jobs = new Map(); next = 0;
  vi.stubGlobal('requestIdleCallback', vi.fn((callback: IdleRequestCallback) => { jobs.set(++next, callback); return next; }));
  vi.stubGlobal('cancelIdleCallback', vi.fn((id: number) => { jobs.delete(id); }));
});
afterEach(() => { warmup?.dispose(); warmup = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

function setup() {
  let lost = false;
  let busy = false;
  const canvas = document.createElement('canvas');
  const cache = { warm: vi.fn(() => true), poll: vi.fn(() => false), clear: vi.fn() };
  const gl = { canvas, isContextLost: () => lost } as unknown as WebGL2RenderingContext;
  warmup = new IdleProgramWarmup(gl, cache as unknown as ProgramCache, () => busy);
  return { canvas, cache, lost: (value: boolean) => { lost = value; }, busy: (value: boolean) => { busy = value; } };
}
function slice(timeRemaining = 20, didTimeout = false) {
  const job = jobs.entries().next().value;
  expect(job).toBeDefined();
  if (!job) return;
  jobs.delete(job[0]);
  job[1]({ didTimeout, timeRemaining: () => timeRemaining });
}

it('issues at most two programs per idle slice and does no work before one', () => {
  const { cache } = setup();
  expect(cache.warm).not.toHaveBeenCalled();
  slice();
  expect(cache.warm).toHaveBeenCalledTimes(2);
  slice();
  expect(cache.warm).toHaveBeenCalledTimes(4);
});

it('waits for idle budget but allows only one program on a timeout', () => {
  const { cache } = setup();
  slice(0);
  expect(cache.warm).not.toHaveBeenCalled();
  slice(0, true);
  expect(cache.warm).toHaveBeenCalledOnce();
});

it('does not warm while a render is pending, then resumes when settled', () => {
  const { cache, busy } = setup();
  busy(true); slice();
  expect(cache.warm).not.toHaveBeenCalled();
  expect(cache.poll).not.toHaveBeenCalled();
  busy(false); slice();
  expect(cache.warm).toHaveBeenCalledTimes(2);
});

it('does not warm during a held pointer or recent movement', () => {
  const { cache } = setup();
  document.dispatchEvent(new Event('pointerdown')); slice();
  vi.advanceTimersByTime(1000); slice();
  expect(cache.warm).not.toHaveBeenCalled();
  document.dispatchEvent(new Event('pointerup')); slice();
  expect(cache.warm).not.toHaveBeenCalled();
  vi.advanceTimersByTime(150);
  document.dispatchEvent(new Event('pointermove')); slice();
  expect(cache.warm).not.toHaveBeenCalled();
  vi.advanceTimersByTime(150); slice();
  expect(cache.warm).toHaveBeenCalledTimes(2);
});

it('drops in-flight work on loss and reissues priorities after restoration', () => {
  const { canvas, cache, lost } = setup();
  slice();
  const first = cache.warm.mock.calls[0];
  lost(true); canvas.dispatchEvent(new Event('webglcontextlost'));
  expect(jobs.size).toBe(0);
  expect(cache.clear).toHaveBeenCalledOnce();
  lost(false); canvas.dispatchEvent(new Event('webglcontextrestored')); slice();
  expect(cache.warm.mock.calls[2]).toEqual(first);
});

it('checks loss even before its event arrives and releases callbacks on disposal', () => {
  const { cache, lost } = setup();
  lost(true); slice();
  expect(cache.warm).not.toHaveBeenCalled();
  warmup!.dispose();
  lost(false); document.dispatchEvent(new Event('pointerup'));
  expect(jobs.size).toBe(0);
});

it('uses a timed fallback, one program at a time, when idle callbacks are absent', () => {
  vi.stubGlobal('requestIdleCallback', undefined);
  const { cache } = setup();
  vi.advanceTimersByTime(31);
  expect(cache.warm).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(cache.warm).toHaveBeenCalledOnce();
  warmup!.dispose();
  vi.advanceTimersByTime(1000);
  expect(cache.warm).toHaveBeenCalledOnce();
});
