import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askOnDeviceGraphV1, createDeferredAskOnDeviceGraphCacheV1 } from './askOnDevice';
import {
  isAskWordReaderWarmV1,
  resetAskWordReaderWarmupForTests,
  runAskWordReaderWarmupSliceV1,
  scheduleAskFirstRequestWarmupV1,
  waitForAskWordReaderWarmV1,
  type AskIdleDeadline,
} from './askWordReaderWarmup';

const PHOTO = { documentId: 'photo-1', width: 6000, height: 4000 } as const;

function createManualIdle() {
  let next: ((deadline?: AskIdleDeadline) => void) | null = null;
  let scheduledCount = 0;
  let cancelledCount = 0;
  return {
    scheduler: {
      request(run: (deadline?: AskIdleDeadline) => void) {
        scheduledCount += 1;
        next = run;
        return () => {
          cancelledCount += 1;
          if (next === run) next = null;
        };
      },
    },
    hasPending: () => next !== null,
    scheduledCount: () => scheduledCount,
    cancelledCount: () => cancelledCount,
    step(deadline?: AskIdleDeadline) {
      const fn = next;
      next = null;
      fn?.(deadline);
    },
    drain(limit = 200) {
      let steps = 0;
      while (next !== null && steps < limit) {
        this.step();
        steps += 1;
      }
      return steps;
    },
  };
}

describe('createDeferredAskOnDeviceGraphCacheV1', () => {
  beforeEach(() => {
    resetAskWordReaderWarmupForTests();
  });

  afterEach(() => {
    resetAskWordReaderWarmupForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('warms up the word reader across idle slices before settling and reuses warm state', () => {
    const idle = createManualIdle();
    const onSettled = vi.fn();
    const cache = createDeferredAskOnDeviceGraphCacheV1(onSettled, idle.scheduler);

    expect(isAskWordReaderWarmV1()).toBe(false);
    cache.request('enhance', PHOTO, null);
    expect(idle.hasPending()).toBe(true);

    // First slice does warmup work and reschedules rather than settling all at once.
    idle.step();
    expect(onSettled).not.toHaveBeenCalled();
    expect(idle.hasPending()).toBe(true);

    const remainingSteps = idle.drain();
    expect(remainingSteps).toBeGreaterThanOrEqual(1);
    expect(isAskWordReaderWarmV1()).toBe(true);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(cache.read('enhance', PHOTO, null)).toEqual(askOnDeviceGraphV1('enhance', PHOTO, null));

    // Once warm, a subsequent request settles in a single idle turn.
    const nextPhoto = { documentId: 'photo-2', width: 6000, height: 4000 } as const;
    cache.request('enhance', nextPhoto, null);
    idle.step();
    expect(onSettled).toHaveBeenCalledTimes(2);
    expect(idle.hasPending()).toBe(false);
  });

  it('returns the exact same graph immediately if readNow is called before warmup finishes', () => {
    const idle = createManualIdle();
    const onSettled = vi.fn();
    const cache = createDeferredAskOnDeviceGraphCacheV1(onSettled, idle.scheduler);

    cache.request('brighter', PHOTO, null);
    idle.step();
    expect(idle.hasPending()).toBe(true);

    const immediate = cache.readNow('brighter', PHOTO, null);
    expect(immediate).toEqual(askOnDeviceGraphV1('brighter', PHOTO, null));
    expect(isAskWordReaderWarmV1()).toBe(true);
    expect(idle.hasPending()).toBe(false);
    expect(idle.cancelledCount()).toBe(1);
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('marks warmup done when early Send calls askOnDeviceGraphV1 directly', async () => {
    expect(isAskWordReaderWarmV1()).toBe(false);
    const warmPromise = waitForAskWordReaderWarmV1();

    const graph = askOnDeviceGraphV1('cooler', PHOTO, null);
    expect(graph).not.toBeNull();
    expect(isAskWordReaderWarmV1()).toBe(true);
    expect(await warmPromise).toBe(true);
  });

  it('defers slices when IdleDeadline timeRemaining is tight or while a pointer drag is active', () => {
    const lowDeadline: AskIdleDeadline = { didTimeout: false, timeRemaining: () => 2 };
    expect(runAskWordReaderWarmupSliceV1(lowDeadline)).toBe(false);
    expect(isAskWordReaderWarmV1()).toBe(false);

    vi.useFakeTimers();
    const fakeDoc = new EventTarget();
    vi.stubGlobal('document', fakeDoc);
    const pendingIdle = new Map<number, (deadline: AskIdleDeadline) => void>();
    let nextId = 0;
    vi.stubGlobal('requestIdleCallback', (cb: (deadline: AskIdleDeadline) => void) => {
      const id = ++nextId;
      pendingIdle.set(id, cb);
      return id;
    });
    vi.stubGlobal('cancelIdleCallback', (id: number) => { pendingIdle.delete(id); });

    const onSettled = vi.fn();
    const cache = createDeferredAskOnDeviceGraphCacheV1(onSettled);
    cache.request('enhance', PHOTO, null);
    expect(pendingIdle.size).toBe(1);

    // Starting a pointer drag cancels the queued idle callback; nothing runs while held.
    fakeDoc.dispatchEvent(new Event('pointerdown'));
    expect(pendingIdle.size).toBe(0);
    vi.advanceTimersByTime(500);
    expect(pendingIdle.size).toBe(0);
    expect(onSettled).not.toHaveBeenCalled();

    // Ending the drag schedules again after the quiet window.
    fakeDoc.dispatchEvent(new Event('pointerup'));
    expect(pendingIdle.size).toBe(0);
    vi.advanceTimersByTime(160);
    expect(pendingIdle.size).toBe(1);

    // A pointermove with buttons held (e.g. drag started before listeners attached) also pauses warmup,
    // and buttons === 0 recovers if pointerup was missed.
    const moveHeld = Object.assign(new Event('pointermove'), { buttons: 1 });
    fakeDoc.dispatchEvent(moveHeld);
    expect(pendingIdle.size).toBe(0);
    vi.advanceTimersByTime(500);
    expect(pendingIdle.size).toBe(0);

    const moveReleased = Object.assign(new Event('pointermove'), { buttons: 0 });
    fakeDoc.dispatchEvent(moveReleased);
    vi.advanceTimersByTime(160);
    expect(pendingIdle.size).toBe(1);

    cache.dispose();
    expect(pendingIdle.size).toBe(0);
  });

  it('drives deferred enhance, first-request warmup, and starter waiter on one shared idle loop', async () => {
    vi.useFakeTimers();
    const pendingIdle = new Map<number, (deadline: AskIdleDeadline) => void>();
    let nextId = 0;
    let maxConcurrent = 0;
    vi.stubGlobal('requestIdleCallback', (cb: (deadline: AskIdleDeadline) => void) => {
      const id = ++nextId;
      pendingIdle.set(id, cb);
      maxConcurrent = Math.max(maxConcurrent, pendingIdle.size);
      return id;
    });
    vi.stubGlobal('cancelIdleCallback', (id: number) => { pendingIdle.delete(id); });

    const onSettled = vi.fn();
    const warmed: string[] = [];
    const cache = createDeferredAskOnDeviceGraphCacheV1(onSettled);
    cache.request('enhance', PHOTO, null);
    const cancelFirst = scheduleAskFirstRequestWarmupV1(
      ['brighter', 'warmer'],
      () => PHOTO,
      () => null,
      (words, photo, stats) => askOnDeviceGraphV1(words, photo, stats),
      graph => { warmed.push(graph.operations.map(op => op.kind).join('+')); },
    );
    const starterWait = waitForAskWordReaderWarmV1();

    expect(pendingIdle.size).toBe(1);
    expect(maxConcurrent).toBe(1);

    // Step through idle callbacks and inter-slice pauses until everything settles.
    const generous: AskIdleDeadline = { didTimeout: false, timeRemaining: () => 40 };
    for (let turn = 0; turn < 60 && (pendingIdle.size > 0 || vi.getTimerCount() > 0); turn += 1) {
      if (pendingIdle.size > 0) {
        const [[id, cb]] = pendingIdle.entries();
        pendingIdle.delete(id);
        cb(generous);
      } else {
        vi.advanceTimersByTime(20);
      }
      expect(pendingIdle.size).toBeLessThanOrEqual(1);
    }

    expect(maxConcurrent).toBe(1);
    expect(isAskWordReaderWarmV1()).toBe(true);
    expect(await starterWait).toBe(true);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(warmed).toHaveLength(2);

    cancelFirst();
    cache.dispose();
    expect(pendingIdle.size).toBe(0);
  });

  it('cancels pending warmup slices when disposed', () => {
    const idle = createManualIdle();
    const onSettled = vi.fn();
    const cache = createDeferredAskOnDeviceGraphCacheV1(onSettled, idle.scheduler);

    cache.request('enhance', PHOTO, null);
    idle.step();
    expect(idle.hasPending()).toBe(true);

    cache.dispose();
    expect(idle.hasPending()).toBe(false);
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('tolerates a minimal document stub without event listeners when waiting for warmup', async () => {
    vi.stubGlobal('document', { createElement: () => ({}) });
    const warmed = await waitForAskWordReaderWarmV1();
    expect(warmed).toBe(true);
    expect(isAskWordReaderWarmV1()).toBe(true);
  });
});
