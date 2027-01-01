/** A limit goes by the work that a program could do, and not by how long it stood behind others. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { afterWork } from './workTime';

const mac = vi.hoisted(() => ({ load: 1 }));
vi.mock('node:os', async (original) => ({ ...await original<typeof import('node:os')>(), availableParallelism: () => 10, loadavg: () => [mac.load, 0, 0] }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
/** After how many seconds by the clock twenty of work are over, `load` being how many want to run on ten cores at that second. */
async function overAfter(load: (at: number) => number): Promise<number> {
  const from = performance.now(), at = (): number => Math.round((performance.now() - from) / 1000);
  let over = -1;
  mac.load = load(0);
  afterWork(20_000, () => { over = at(); });
  while (over < 0 && at() < 100) { mac.load = load(at()); await vi.advanceTimersByTimeAsync(1000); }
  return over;
}

it('takes as long as it says on a quiet Mac, longer on a crowded one and only for as long as that is crowded, and by the clock never more than twice as long', async () => {
  expect([await overAfter(() => 3), await overAfter(() => 16), await overAfter((at) => (at < 10 ? 16 : 3)), await overAfter(() => 1000)]).toEqual([20, 32, 24, 40]);
});

it('is never over where it was stopped', async () => {
  const over = vi.fn();
  afterWork(5000, over)();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(over).not.toHaveBeenCalled();
});
