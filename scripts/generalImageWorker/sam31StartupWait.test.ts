import { describe, expect, it } from 'vitest';

import { waitForSam31Startup } from './sam31StartupWait';

/** A runner that turns ready or failed after `after` polls, on a fake clock. */
function fake(outcome: 'ready' | 'failed' | 'never', after: number) {
  let polls = 0; let clock = 0; const slow: number[] = [];
  const sam = {
    snapshot: () => ({ state: outcome === 'ready' && polls >= after ? 'ready' as const : 'unavailable' as const }),
    get failed() { return outcome === 'failed' && polls >= after; },
  };
  const options = { now: () => clock, sleep: async (ms: number) => { polls += 1; clock += ms; }, onSlow: () => { slow.push(clock); } };
  return { sam, options, polls: () => polls, slow };
}

describe('SAM 3.1 startup wait', () => {
  it('returns at once when segmentation is already ready, without a progress line', async () => {
    const run = fake('ready', 0);
    expect(await waitForSam31Startup(run.sam, run.options)).toBe('ready');
    expect(run.polls()).toBe(0);
    expect(run.slow).toEqual([]);
  });

  it('waits until segmentation is ready, saying once that it is waiting', async () => {
    const run = fake('ready', 20);
    expect(await waitForSam31Startup(run.sam, run.options)).toBe('ready');
    expect(run.polls()).toBe(20);
    expect(run.slow).toHaveLength(1);
  });

  it('stops at the first failure instead of waiting out the limit', async () => {
    const run = fake('failed', 3);
    expect(await waitForSam31Startup(run.sam, run.options)).toBe('failed');
    expect(run.polls()).toBe(3);
  });

  it('gives up after the bound and never hangs', async () => {
    const run = fake('never', 0);
    expect(await waitForSam31Startup(run.sam, { ...run.options, timeoutMs: 60_000, pollMs: 250 })).toBe('timed-out');
    expect(run.polls()).toBe(240);
  });
});
