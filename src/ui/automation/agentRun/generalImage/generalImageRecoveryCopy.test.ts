import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as ROUTING } from '@/automationRuntime/generalImage/generalImageModelRoutingCopy';
import { GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';

describe('rate-limit and quota advice', () => {
  it('tells a busy service to wait, and never mentions a quota', () => {
    expect(COPY.guidance.modelRefusal['provider-rate-limited']).toMatch(/Try Again/u);
    expect(COPY.guidance.modelRefusalFresh['provider-rate-limited']).toMatch(/New Request/u);
    for (const text of [COPY.guidance.modelRefusal['provider-rate-limited'], COPY.guidance.modelRefusalFresh['provider-rate-limited'], ROUTING.refusal['provider-rate-limited']]) {
      expect(text).toMatch(/busy|wait/iu);
      expect(text).not.toMatch(/quota/iu);
    }
  });
  it('tells a used-up quota how to carry on now, and never promises Try Again', () => {
    const text = COPY.guidance.modelRefusal['provider-quota'];
    expect(text).toMatch(/restart the engine with a different model/iu);
    expect(text).toMatch(/quota resets/u);
    expect(text).not.toContain('Try Again');
    expect(ROUTING.refusal['provider-quota']).toMatch(/quota/u);
    expect(Object.keys(COPY.guidance.modelRefusalFresh)).not.toContain('provider-quota');
  });
});
