import { describe, expect, it } from 'vitest';

import { isScrubGesture, scrubMultiplier, scrubValue } from './scrub';

describe('scrubMultiplier', () => {
  it('is 1x with no modifiers', () => {
    expect(scrubMultiplier()).toBe(1);
    expect(scrubMultiplier({})).toBe(1);
  });

  it('is coarse (10x) with Shift and fine (0.1x) with Alt', () => {
    expect(scrubMultiplier({ shift: true })).toBe(10);
    expect(scrubMultiplier({ alt: true })).toBe(0.1);
  });

  it('prefers Shift when both modifiers are held', () => {
    expect(scrubMultiplier({ shift: true, alt: true })).toBe(10);
  });
});

describe('scrubValue', () => {
  const config = { step: 1, min: 0, max: 100, pixelsPerStep: 4 };

  it('returns the start value when there is no movement', () => {
    expect(scrubValue(50, 0, config)).toBe(50);
  });

  it('increases with rightward travel and decreases with leftward travel', () => {
    expect(scrubValue(50, 40, config)).toBe(60); // 40px / 4px-per-step = 10 steps
    expect(scrubValue(50, -40, config)).toBe(40);
  });

  it('clamps to the configured range', () => {
    expect(scrubValue(95, 1000, config)).toBe(100);
    expect(scrubValue(5, -1000, config)).toBe(0);
  });

  it('applies the coarse/fine modifiers', () => {
    expect(scrubValue(0, 4, config, { shift: true })).toBe(10); // 1 step * 10
    expect(scrubValue(50, 40, config, { alt: true })).toBe(51); // 10 steps * 0.1 = 1
  });

  it('snaps to a fractional step grid anchored at min', () => {
    const fine = { step: 0.1, min: -1, max: 1, pixelsPerStep: 4 };
    expect(scrubValue(0, 4, fine)).toBe(0.1);
    // exact (no accumulated binary-float fuzz) thanks to the toFixed(6) normalization
    expect(scrubValue(0, 12, fine)).toBe(0.3);
  });

  it('respects pixelsPerStep sensitivity', () => {
    const sensitive = { step: 1, min: 0, max: 100, pixelsPerStep: 1 };
    expect(scrubValue(0, 10, sensitive)).toBe(10);
    const coarse = { step: 1, min: 0, max: 100, pixelsPerStep: 20 };
    expect(scrubValue(0, 10, coarse)).toBe(1); // 10/20 = 0.5 step -> snaps to 1... round(0.5)=1
  });

  it('falls back to a sane step and sensitivity for degenerate config', () => {
    expect(scrubValue(0, 4, { step: 0, min: 0, max: 100 })).toBe(1); // step<=0 -> 1
    expect(scrubValue(0, 4, { step: 1, min: 0, max: 100, pixelsPerStep: 0 })).toBe(1); // pps<=0 -> default 4
  });

  it('never returns negative zero', () => {
    expect(Object.is(scrubValue(0, -0.0001, config), -0)).toBe(false);
  });
});

describe('isScrubGesture', () => {
  it('is false for small jitter within the threshold', () => {
    expect(isScrubGesture(2, 1)).toBe(false);
    expect(isScrubGesture(3, 0)).toBe(false);
  });

  it('is true once movement exceeds the threshold on either axis', () => {
    expect(isScrubGesture(4, 0)).toBe(true);
    expect(isScrubGesture(0, -5)).toBe(true);
  });
});
