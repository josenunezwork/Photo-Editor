import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/seamCarving', () => ({
  planCarveWorking: vi.fn(),
  resampleBilinearSteps: vi.fn(),
  seamCarveSteps: vi.fn(),
}));

import { drainCooperatively } from './contentAwareScaleCooperative';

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
});
