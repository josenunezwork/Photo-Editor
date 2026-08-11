import { describe, expect, it } from 'vitest';

import { shouldEvaluatePixelProvenance } from './pixelProvenancePlacement';

describe('pixel provenance one-shot pointer contract', () => {
  it('never evaluates from pointer movement, even while the inspector is armed', () => {
    expect(shouldEvaluatePixelProvenance(true, 'move', 0)).toBe(false);
    expect(shouldEvaluatePixelProvenance(false, 'move', 0)).toBe(false);
  });

  it('evaluates exactly on an armed primary pointer down', () => {
    expect(shouldEvaluatePixelProvenance(true, 'down', 0)).toBe(true);
    expect(shouldEvaluatePixelProvenance(true, 'down', 2)).toBe(false);
    expect(shouldEvaluatePixelProvenance(false, 'down', 0)).toBe(false);
  });
});
