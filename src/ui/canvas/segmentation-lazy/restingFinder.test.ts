import { afterEach, expect, it, vi } from 'vitest';

const { retired } = vi.hoisted(() => ({ retired: vi.fn() }));
vi.mock('./objectSegmentationClient', () => ({ connectObjectSegmentation: () => ({ port: new MessageChannel().port1, disconnect: () => undefined }), retireIdleWorker: retired }));

import { restingFinder } from './restingFinder';

afterEach(() => { vi.useRealTimers(); });

it('gives the memory of the model back once nobody has asked for it for a while, and never while one still uses it', () => {
  vi.useFakeTimers();
  const finder = restingFinder(), ask = () => finder.connect(() => undefined), first = ask(), second = ask();
  second.disconnect();
  second.disconnect();
  vi.advanceTimersByTime(60_000);
  expect(retired).not.toHaveBeenCalled();
  first.disconnect();
  vi.advanceTimersByTime(1000);
  // Wanted again before its rest is over: it goes on.
  const third = ask();
  vi.advanceTimersByTime(60_000);
  expect(retired).not.toHaveBeenCalled();
  third.disconnect();
  vi.advanceTimersByTime(60_000);
  expect(retired).toHaveBeenCalledTimes(1);
  ask().disconnect();
  finder.close();
  vi.advanceTimersByTime(60_000);
  expect(retired).toHaveBeenCalledTimes(2);
});
