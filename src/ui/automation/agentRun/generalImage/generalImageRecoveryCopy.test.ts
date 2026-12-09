import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';

describe('rate-limit advice', () => {
  it('does not promise that waiting fixes a used-up quota, and names a way to carry on now', () => {
    for (const text of [COPY.guidance.modelRefusal['provider-rate-limited'], COPY.guidance.modelRefusalFresh['provider-rate-limited']]) {
      expect(text).toMatch(/quota/u);
      expect(text).toMatch(/resets/u);
      expect(text).toMatch(/restart the engine with a different model/u);
    }
  });
});
