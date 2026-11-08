import { describe, expect, it } from 'vitest';
import { replacementMemoryReservation } from './replaceContentsMemory';

describe('replacement memory reservation', () => {
  it('admits the observed unmasked pouch and a second retained revision under the existing cap', () => {
    const baseline = 386_752_289, cap = 1_073_741_824;
    const reserve = replacementMemoryReservation(1238, 2124, 1238, 2124, true, 13_659);
    expect(baseline + reserve.initial + reserve.retained).toBeLessThan(cap);
    expect(baseline + reserve.initial + 2 * reserve.retained).toBeLessThan(cap);
    expect(baseline + 2 * reserve.retained + reserve.replay).toBeLessThan(cap);
    expect(baseline + reserve.initial + 4 * reserve.retained).toBeGreaterThan(cap);
  });

  it('keeps the previous conservative envelopes for masked or rescaled paths', () => {
    const reserve = replacementMemoryReservation(4, 5, 6, 7, false, 100);
    expect(reserve).toEqual({ retained: 20 * (20 + 42), initial: 112 * 20 + 160 * 42, replay: 160 * (20 + 42) });
  });
});
