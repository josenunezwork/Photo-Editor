import { beforeEach, describe, expect, it, vi } from 'vitest';
import { passTime, skippableClock } from './skippableClock';

it('fires every timer due in the time it passes, chained ones too, without waiting for it', async () => {
  const real = performance.now();
  skippableClock();
  const fired: number[] = [];
  const start = Date.now();
  setTimeout(() => { fired.push(Date.now() - start); setTimeout(() => { fired.push(Date.now() - start); }, 20_000); }, 20_000);
  setTimeout(() => { fired.push(-1); }, 90_000);
  await passTime(60_000);
  expect(fired).toEqual([20_000, 40_000]);
  expect(performance.now() - real).toBeLessThan(20_000);
});

it('still runs by itself, so a polled wait resolves', async () => {
  skippableClock();
  let done = false;
  setTimeout(() => { done = true; }, 30);
  await vi.waitFor(() => { expect(done).toBe(true); });
});

describe('called from beforeEach', () => {
  beforeEach(skippableClock);
  it('covers the test', async () => {
    let done = false;
    setTimeout(() => { done = true; }, 60_000);
    await passTime(60_000);
    expect(done).toBe(true);
  });
});

it('hands real timers back after a test, and refuses to pass time without a clock', async () => {
  expect(vi.isFakeTimers()).toBe(false);
  await expect(passTime(1)).rejects.toThrow('skippableClock');
});
