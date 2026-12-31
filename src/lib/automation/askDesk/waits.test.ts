import { expect, it, vi } from 'vitest';
import { openClock, openWaits } from './waits';

it('counts each moment of waiting once, however many wait', async () => {
  let now = 0, first: () => void = () => undefined, second: () => void = () => undefined;
  const waits = openWaits(() => now), one = waits.during(() => new Promise<void>((done) => { first = done; }))(), two = waits.during(() => new Promise<void>((done) => { second = done; }))();
  now = 5; first(); await one;
  now = 9; expect(waits.ms()).toBe(9);
  second(); await two;
  now = 20; expect(waits.ms()).toBe(9);
});

it('ends a time, and not while somebody is waited for', async () => {
  vi.useFakeTimers();
  try {
    let waited = 0;
    const clock = openClock(100, () => waited);
    await vi.advanceTimersByTimeAsync(60);
    waited = 50;
    await vi.advanceTimersByTimeAsync(60);
    expect(clock.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(40);
    expect(clock.signal.aborted).toBe(true);
    await expect(clock.over).rejects.toThrow('The time was up.');
  } finally { vi.useRealTimers(); }
});
