import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CarveImage } from '@/lib/seamCarving';

vi.mock('@/lib/seamCarving', () => ({
  planCarveWorking: vi.fn(),
  resampleBilinearSteps: vi.fn(),
  seamCarveSteps: vi.fn(),
}));

import { planCarveWorking, resampleBilinearSteps, seamCarveSteps } from '@/lib/seamCarving';

import {
  contentAwareScaleWorkSteps,
  drainCooperatively,
  MAX_CONTENT_AWARE_SCALE_STEPS_PER_PUMP,
} from './contentAwareScaleCooperative';

function image(width: number, height: number, marker: number): CarveImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(marker) };
}

function drainSteps<T>(steps: Generator<void, T, void>): T {
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('drainCooperatively', () => {
  it('returns a completed value without yielding partial output', async () => {
    function* steps(): Generator<void, string, void> { yield; return 'complete'; }
    await expect(drainCooperatively(steps(), new AbortController().signal, () => true)).resolves.toBe('complete');
  });

  it('retires the iterator before publication when currentness changes during a pump', async () => {
    let retired = false;
    function* steps(): Generator<void, string, void> {
      try { yield; yield; return 'partial'; } finally { retired = true; }
    }
    let checks = 0;
    await expect(drainCooperatively(steps(), new AbortController().signal, () => ++checks < 2)).resolves.toBeNull();
    expect(retired).toBe(true);
  });

  it('retires an iterator immediately when cancellation already won', async () => {
    const steps = {
      next: vi.fn(() => ({ done: false as const, value: undefined })),
      return: vi.fn(() => ({ done: true as const, value: 'complete' })),
      throw: vi.fn(),
      [Symbol.iterator]() { return this; },
    } as unknown as Generator<void, string, void>;
    const controller = new AbortController();
    controller.abort();
    await expect(drainCooperatively(steps, controller.signal, () => true)).resolves.toBeNull();
    expect(steps.next).not.toHaveBeenCalled();
    expect(steps.return).toHaveBeenCalledOnce();
  });

  it('yields after a deterministic number of chunks when the performance clock is frozen', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout: globalThis.setTimeout });
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    const steps = {
      next: vi.fn(() => ({ done: false as const, value: undefined })),
      return: vi.fn(() => ({ done: true as const, value: 'complete' })),
      throw: vi.fn(),
      [Symbol.iterator]() { return this; },
    } as unknown as Generator<void, string, void>;
    const controller = new AbortController();
    const isCurrent = vi.fn(() => true);

    try {
      const draining = drainCooperatively(steps, controller.signal, isCurrent);
      expect(steps.next).toHaveBeenCalledTimes(MAX_CONTENT_AWARE_SCALE_STEPS_PER_PUMP);
      expect(isCurrent).toHaveBeenCalledTimes(2);
      controller.abort();
      await vi.advanceTimersByTimeAsync(0);
      await expect(draining).resolves.toBeNull();
      expect(steps.return).toHaveBeenCalledOnce();
    } finally {
      now.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('retires a yielded stage before its completed buffer can publish when cancellation wins inside a pump', async () => {
    const controller = new AbortController();
    const complete = image(2, 2, 99);
    let calls = 0;
    const steps = {
      next: vi.fn(() => {
        calls += 1;
        if (calls === 1) {
          controller.abort();
          return { done: false as const, value: undefined };
        }
        return { done: true as const, value: complete };
      }),
      return: vi.fn(() => ({ done: true as const, value: complete })),
      throw: vi.fn(),
      [Symbol.iterator]() { return this; },
    } as unknown as Generator<void, CarveImage, void>;

    await expect(drainCooperatively(steps, controller.signal, () => true)).resolves.toBeNull();
    expect(steps.next).toHaveBeenCalledOnce();
    expect(steps.return).toHaveBeenCalledOnce();
  });

  it('retires stale work before scheduling another timeout', async () => {
    vi.useFakeTimers();
    const timeout = vi.fn((callback: TimerHandler) => {
      if (typeof callback === 'function') callback();
      return 0;
    });
    vi.stubGlobal('window', { setTimeout: timeout });
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    const steps = {
      next: vi.fn(() => ({ done: false as const, value: undefined })),
      return: vi.fn(() => ({ done: true as const, value: 'complete' })),
      throw: vi.fn(),
      [Symbol.iterator]() { return this; },
    } as unknown as Generator<void, string, void>;
    const isCurrent = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);

    try {
      await expect(drainCooperatively(steps, new AbortController().signal, isCurrent)).resolves.toBeNull();
      expect(steps.next).toHaveBeenCalledTimes(MAX_CONTENT_AWARE_SCALE_STEPS_PER_PUMP);
      expect(steps.return).toHaveBeenCalledOnce();
      expect(timeout).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe('contentAwareScaleWorkSteps', () => {
  it('uses distinct staged buffers at scaled dimensions, then restores the requested dimensions', () => {
    const source = image(10, 6, 1);
    const working = image(5, 3, 2);
    const carved = image(4, 2, 3);
    const final = image(8, 4, 4);
    vi.mocked(planCarveWorking).mockReturnValue({ scale: 0.5, width: 4, height: 2 });
    vi.mocked(resampleBilinearSteps).mockImplementation(function* (input, width, height) {
      if (input === source) {
        expect([width, height]).toEqual([5, 3]);
        yield;
        return working;
      }
      expect(input).toBe(carved);
      expect([width, height]).toEqual([8, 4]);
      yield;
      return final;
    });
    vi.mocked(seamCarveSteps).mockImplementation(function* (input, width, height) {
      expect(input).toBe(working);
      expect([width, height]).toEqual([4, 2]);
      yield;
      return carved;
    });

    expect(drainSteps(contentAwareScaleWorkSteps(source, 8, 4))).toBe(final);
    expect(planCarveWorking).toHaveBeenCalledWith(10, 6, 8, 4);
    expect(resampleBilinearSteps).toHaveBeenCalledTimes(2);
    expect(seamCarveSteps).toHaveBeenCalledTimes(1);
  });

  it('does not resample when the working plan is already full size and carving reaches the target', () => {
    const source = image(5, 3, 11);
    const carved = image(4, 2, 12);
    vi.mocked(planCarveWorking).mockReturnValue({ scale: 1, width: 4, height: 2 });
    vi.mocked(seamCarveSteps).mockImplementation(function* (input, width, height) {
      expect(input).toBe(source);
      expect([width, height]).toEqual([4, 2]);
      yield;
      return carved;
    });

    expect(drainSteps(contentAwareScaleWorkSteps(source, 4, 2))).toBe(carved);
    expect(resampleBilinearSteps).not.toHaveBeenCalled();
  });

  it('restores an output whose height alone misses the requested dimensions', () => {
    const source = image(4, 3, 21);
    const carved = image(4, 5, 22);
    const final = image(4, 7, 23);
    vi.mocked(planCarveWorking).mockReturnValue({ scale: 1, width: 4, height: 7 });
    vi.mocked(seamCarveSteps).mockImplementation(function* () { yield; return carved; });
    vi.mocked(resampleBilinearSteps).mockImplementation(function* (input, width, height) {
      expect(input).toBe(carved);
      expect([width, height]).toEqual([4, 7]);
      yield;
      return final;
    });

    expect(drainSteps(contentAwareScaleWorkSteps(source, 4, 7))).toBe(final);
    expect(resampleBilinearSteps).toHaveBeenCalledOnce();
  });
});
