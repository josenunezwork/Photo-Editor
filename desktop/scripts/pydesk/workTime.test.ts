/** A limit goes by the work that a program could do, and not by how long it stood behind others. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { afterWork } from './workTime';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
/** After how many milliseconds by the clock it is over, `share` being what the Mac gives to each at that time. */
async function overAfter(ms: number, share: (at: number) => number): Promise<number> {
  const from = performance.now();
  let over = -1;
  afterWork(ms, () => { over = performance.now() - from; }, () => share(performance.now() - from));
  for (let n = 0; n < 2000 && over < 0; n += 1) await vi.advanceTimersByTimeAsync(50);
  return over;
}

it('takes as long as it says on a quiet Mac, longer on a crowded one, and only for as long as that is crowded', async () => {
  expect(await overAfter(20_000, () => 1)).toBe(20_000);
  const crowded = await overAfter(20_000, () => 0.5), atFirst = await overAfter(20_000, (at) => (at <= 10_000 ? 0.5 : 1));
  expect(crowded).toBeGreaterThan(39_000);
  expect(crowded).toBeLessThan(41_000);
  expect(atFirst).toBeGreaterThan(24_500);
  expect(atFirst).toBeLessThan(25_500);
});

it('is over on the real Mac as well, however crowded, and never where it was stopped', async () => {
  const over = vi.fn(), stopped = vi.fn();
  afterWork(5000, over);
  afterWork(5000, stopped)();
  await vi.advanceTimersByTimeAsync(4 * 5000 + 1000);
  expect([over.mock.calls.length, stopped.mock.calls.length]).toEqual([1, 0]);
});
