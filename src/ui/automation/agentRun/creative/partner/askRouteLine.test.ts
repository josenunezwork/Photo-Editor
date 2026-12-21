import { describe, expect, it } from 'vitest';
import { askRouteLine, askTurnRouteLine } from '@/ui/automation/agentRun/creative/partner/askRouteLine';

const base = { hasWords: true, route: 'engine' as const, minutes: null, imageCapMicros: null };

describe('askRouteLine', () => {
  it('says nothing for an empty composer or an unknown route', () => {
    expect(askRouteLine({ ...base, hasWords: false })).toBeNull();
    expect(askRouteLine({ ...base, route: null })).toBeNull();
  });
  it('names the device for words Ask serves itself, whatever the engine history says', () => {
    expect(askRouteLine({ ...base, route: 'device', minutes: 4, imageCapMicros: 500_000 })).toBe('On this device · a few seconds');
  });
  it('uses the engine timing history, or says "usually a few minutes" without any', () => {
    expect(askRouteLine({ ...base, minutes: 3 })).toBe('Image engine · about 3 minutes');
    expect(askRouteLine({ ...base, minutes: 1 })).toBe('Image engine · about a minute');
    expect(askRouteLine({ ...base })).toBe('Image engine · usually a few minutes');
  });
  it('shows the image cap when paid images are on, with or without history (the dropped-cost bug)', () => {
    expect(askRouteLine({ ...base, minutes: 3, imageCapMicros: 120_000 })).toBe('Image engine · about 3 minutes · up to $0.12 for paid images');
    expect(askRouteLine({ ...base, imageCapMicros: 1_000_000 })).toBe('Image engine · usually a few minutes · up to $1.00 for paid images');
  });
  it('omits the cost when the cap is unknown or zero', () => {
    expect(askRouteLine({ ...base, imageCapMicros: 0 })).toBe('Image engine · usually a few minutes');
    expect(askRouteLine({ ...base, imageCapMicros: Number.NaN })).toBe('Image engine · usually a few minutes');
  });
});

describe('askTurnRouteLine', () => {
  it('says nothing for a turn with no known route', () => {
    expect(askTurnRouteLine(null)).toBeNull();
  });
  it('says a device turn sent nothing', () => {
    expect(askTurnRouteLine({ route: 'device' })).toBe('On this device · nothing sent');
  });
  it('reads the engine run’s own image allowance: positive is on with its cap, zero is off, unknown says nothing', () => {
    expect(askTurnRouteLine({ route: 'engine', imageAllowanceMicros: 1_500_000 })).toBe('Sent to the image engine · paid images on, up to $1.50');
    expect(askTurnRouteLine({ route: 'engine', imageAllowanceMicros: 0 })).toBe('Sent to the image engine · paid images off');
    expect(askTurnRouteLine({ route: 'engine', imageAllowanceMicros: null })).toBeNull();
    expect(askTurnRouteLine({ route: 'engine', imageAllowanceMicros: Number.NaN })).toBeNull();
  });
});
