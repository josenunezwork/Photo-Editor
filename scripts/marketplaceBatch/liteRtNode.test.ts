import { describe, expect, it } from 'vitest';

import { liteRtNodeThreadCount, liteRtNodeThreadsForWorkers } from './liteRtNode';

describe('the threads of the cut-out model', () => {
  it('leave room for a second command, and go no further than they help', () => {
    for (let cores = 2; cores <= 64; cores += 1) expect(2 * liteRtNodeThreadCount({}, cores)).toBeLessThanOrEqual(cores);
    expect([1, 2, 8, 10, 16, 30].map((cores) => liteRtNodeThreadCount({}, cores))).toEqual([1, 1, 4, 5, 8, 8]);
  });
  it('are what the person says, also where many workers share the cores', () => {
    expect(['off', '3', '99'].map((said) => liteRtNodeThreadCount({ GIMPSHOP_OBJECT_MODEL_THREADS: said }, 30))).toEqual([0, 3, 16]);
    expect([liteRtNodeThreadsForWorkers(10, {}, 30), liteRtNodeThreadsForWorkers(10, { GIMPSHOP_OBJECT_MODEL_THREADS: '3' }, 30)]).toEqual([3, undefined]);
  });
});
