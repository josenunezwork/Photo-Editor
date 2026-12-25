import { expect, it } from 'vitest';
import { keepsScaledEditInsideNativeRegion } from '@/test/canonicalRegionKeepCase';

it('keeps generative LayerProgram patches and follow-ups inside the original native region on a downscaled 12 MP photo', async () => {
  await expect(keepsScaledEditInsideNativeRegion(4000, 3000)).resolves.toBeUndefined();
}, 180_000);
