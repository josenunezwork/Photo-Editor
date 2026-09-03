import { describe, expect, it } from 'vitest';

import { formatDurationMs } from './runDurationFormat';

describe('formatDurationMs', () => {
  it('keeps sub-second spans in milliseconds', () => {
    expect(formatDurationMs(0)).toBe('0 ms');
    expect(formatDurationMs(999)).toBe('999 ms');
  });

  it('rounds to whole seconds below a minute', () => {
    expect(formatDurationMs(1_000)).toBe('1s');
    expect(formatDurationMs(1_499)).toBe('1s');
    expect(formatDurationMs(1_500)).toBe('2s');
    expect(formatDurationMs(59_400)).toBe('59s');
  });

  it('carries minute and hour tiers with zero-padded remainders', () => {
    expect(formatDurationMs(60_000)).toBe('1m 00s');
    expect(formatDurationMs(65_000)).toBe('1m 05s');
    expect(formatDurationMs(3_540_000)).toBe('59m 00s');
    expect(formatDurationMs(3_600_000)).toBe('1h 00m');
    expect(formatDurationMs(3_960_000)).toBe('1h 06m');
  });

  /**
   * The load-bearing case. `AgentRunInsightsPanel.tsx`'s `formatMs` renders this
   * exact input as "1.1s"; this formatter renders "1s". The divergence is
   * deliberate — run elapsed time rounds to whole seconds and reaches hours,
   * provider latency keeps a tenth and never reaches a minute. If a future
   * change makes these two agree here, it has silently coarsened every latency
   * reading on the insights panel, and this expectation is the tripwire.
   */
  it("disagrees with the insights panel's latency formatter at 1,050 ms", () => {
    expect(formatDurationMs(1_050)).toBe('1s');
    expect(formatDurationMs(1_050)).not.toBe('1.1s');
  });
});
