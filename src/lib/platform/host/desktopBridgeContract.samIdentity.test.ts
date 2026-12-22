import { describe, expect, it } from 'vitest';

import { DESKTOP_SAM31_CHECKPOINT_SHA256 } from '@/lib/platform/host/desktopBridgeContract';
import { SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/localSamIdentity';

// desk-samidseam: the contract imports nothing, so it carries its own copy of the SAM 3.1 checkpoint hash for the
// desktop shell (desktop/ may import only the contract from src/, ADR 0255). This pins the copy to the one source.
// The desktop call site is `sam31CoremlCacheRoot` in desktop/src/sections/models.ts; models.coreml.test.ts
// ("matches sam31Runner") checks it picks the same cache as sam31Runner, which reads localSamIdentity's value.
describe('desktop SAM 3.1 checkpoint identity', () => {
  it('the contract copy equals localSamIdentity', () => {
    expect(DESKTOP_SAM31_CHECKPOINT_SHA256).toBe(SAM31_CHECKPOINT_SHA256);
    expect(DESKTOP_SAM31_CHECKPOINT_SHA256).toMatch(/^[0-9a-f]{64}$/u);
  });
});
