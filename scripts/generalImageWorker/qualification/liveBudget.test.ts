import { describe, expect, it, vi } from 'vitest';

import { LIVE_CALL_RESERVE_MICROS, createLiveCallReservation } from './liveBudget';

describe('live qualification reservation', () => {
  it('refuses a dispatch before any transport call when its conservative reserve is unavailable', async () => {
    const reserve = createLiveCallReservation(LIVE_CALL_RESERVE_MICROS - 1, 1); const fetcher = vi.fn();
    if (reserve.reserve()) await fetcher();
    expect(fetcher).not.toHaveBeenCalled(); expect(reserve.calls).toBe(0);
  });

  it('retains every dispatch reservation and enforces the call cap', () => {
    const reserve = createLiveCallReservation(LIVE_CALL_RESERVE_MICROS * 3, 2);
    expect(reserve.reserve()).toBe(true); expect(reserve.reserve()).toBe(true); expect(reserve.reserve()).toBe(false);
    expect(reserve.reservedMicros).toBe(LIVE_CALL_RESERVE_MICROS * 2);
  });
});
