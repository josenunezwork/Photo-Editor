import { describe, expect, it } from 'vitest';
import { askRouteLine } from '@/ui/automation/agentRun/creative/partner/askRouteLine';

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
    expect(askRouteLine({ ...base, minutes: 3, imageCapMicros: 120_000 })).toBe('Image engine · about 3 minutes · up to $0.12 in image generation');
    expect(askRouteLine({ ...base, imageCapMicros: 1_000_000 })).toBe('Image engine · usually a few minutes · up to $1.00 in image generation');
  });
  it('omits the cost when the cap is unknown or zero', () => {
    expect(askRouteLine({ ...base, imageCapMicros: 0 })).toBe('Image engine · usually a few minutes');
    expect(askRouteLine({ ...base, imageCapMicros: Number.NaN })).toBe('Image engine · usually a few minutes');
  });
});
