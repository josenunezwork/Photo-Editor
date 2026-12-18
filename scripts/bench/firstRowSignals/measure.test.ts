import { describe, expect, it } from 'vitest';

import { localMethodIdentity } from '@/lib/automation/generalImage/methodLocalCatalog';
import type { LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodRecipeCheck } from '@/lib/automation/generalImage/methodRecipeTypes';
import { computeGuardHeadroom, wilsonCi95 } from './measure';

describe('firstRowSignals harness helpers', () => {
  it('computes 95% Wilson score confidence intervals matching the E7 bar boundaries', () => {
    const bar = wilsonCi95(72, 120);
    expect(bar.low).toBeGreaterThan(0.5);
    expect(bar.high).toBeLessThan(0.69);

    const chance = wilsonCi95(12, 120);
    expect(chance.low).toBeLessThan(0.1);
    expect(chance.high).toBeGreaterThan(0.1);
  });

  it('computes minimum normalized guard headroom across required numeric checks', async () => {
    const specs: GeneralImageMethodRecipeCheck[] = [
      { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
      { ...await localMethodIdentity('background-residual'), scope: 'background', unit: 'channel-rms', required: true, maximum: 8 },
      { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
    ];
    const receipt: LocalMethodReceipt = {
      methodDigest: 'a'.repeat(64),
      invocationDigest: 'b'.repeat(64),
      catalogDigest: 'c'.repeat(64),
      pixelDigest: 'd'.repeat(64),
      source: { width: 1000, height: 1000, identity: 'x', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' },
      failures: [],
      checks: [
        { metric: 'subject-position', required: true, value: 0.0125, status: 'pass', reason: null },
        { metric: 'background-residual', required: true, value: 6, status: 'pass', reason: null },
        { metric: 'source-preservation', required: true, value: 0, status: 'pass', reason: null },
      ],
    };
    // subject-position headroom = (0.025 - 0.0125) / 0.025 = 0.5; background-residual = (8 - 6) / 8 = 0.25.
    expect(computeGuardHeadroom(receipt, specs)).toBeCloseTo(0.25, 6);
  });
});
