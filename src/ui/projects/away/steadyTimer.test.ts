import { afterEach, expect, it, vi } from 'vitest';
import { createSteadyTimer, type SteadyTimerWorker } from './steadyTimer';

afterEach(() => vi.useRealTimers());

function fakeWorker() {
  const errorListeners: Array<() => void> = [];
  const worker: SteadyTimerWorker & { started: Map<number, number>; terminated: boolean; fail(): void; tickAll(): void } = {
    started: new Map(),
    terminated: false,
    onmessage: null,
    postMessage(message) {
      if (message.type === 'start') worker.started.set(message.id, message.ms);
      else worker.started.delete(message.id);
    },
    terminate() { worker.terminated = true; worker.started.clear(); },
    addEventListener(_type, listener) { errorListeners.push(listener); },
    fail() { for (const listener of errorListeners) listener(); },
    tickAll() { for (const id of worker.started.keys()) worker.onmessage?.({ data: { id } } as MessageEvent<{ id: number }>); },
  };
  return worker;
}

it('delivers the worker’s ticks to the run that asked for them', () => {
  const worker = fakeWorker();
  const timer = createSteadyTimer(() => worker);
  const tick = vi.fn();
  timer.set(tick, 3_000);
  expect([...worker.started.values()]).toEqual([3_000]);
  worker.tickAll();
  worker.tickAll();
  expect(tick).toHaveBeenCalledTimes(2);
});

it('ends the ticks on clear and stops the worker once no run needs it', () => {
  const worker = fakeWorker();
  const makeWorker = vi.fn(() => worker);
  const timer = createSteadyTimer(makeWorker);
  const first = vi.fn();
  const second = vi.fn();
  const a = timer.set(first, 3_000);
  const b = timer.set(second, 3_000);
  expect(makeWorker).toHaveBeenCalledTimes(1);
  timer.clear(a);
  worker.tickAll();
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
  expect(worker.terminated).toBe(false);
  timer.clear(b);
  expect(worker.terminated).toBe(true);
  worker.onmessage?.({ data: { id: 2 } } as MessageEvent<{ id: number }>);
  expect(second).toHaveBeenCalledTimes(1);
});

it('falls back to the page timer and says so when the worker cannot start', () => {
  vi.useFakeTimers();
  const onFallback = vi.fn();
  const makeWorker = vi.fn((): SteadyTimerWorker => { throw new Error('no workers here'); });
  const timer = createSteadyTimer(makeWorker, onFallback);
  const tick = vi.fn();
  const handle = timer.set(tick, 1_000);
  expect(onFallback).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(3_000);
  expect(tick).toHaveBeenCalledTimes(3);
  timer.clear(handle);
  vi.advanceTimersByTime(3_000);
  expect(tick).toHaveBeenCalledTimes(3);
  // A later run does not try the broken worker again.
  timer.clear(timer.set(vi.fn(), 1_000));
  expect(makeWorker).toHaveBeenCalledTimes(1);
  expect(onFallback).toHaveBeenCalledTimes(1);
});

it('moves running ticks to the page timer when the worker fails after starting', () => {
  vi.useFakeTimers();
  const worker = fakeWorker();
  const onFallback = vi.fn();
  const timer = createSteadyTimer(() => worker, onFallback);
  const tick = vi.fn();
  timer.set(tick, 1_000);
  worker.fail();
  expect(onFallback).toHaveBeenCalledTimes(1);
  expect(worker.terminated).toBe(true);
  vi.advanceTimersByTime(2_000);
  expect(tick).toHaveBeenCalledTimes(2);
});
