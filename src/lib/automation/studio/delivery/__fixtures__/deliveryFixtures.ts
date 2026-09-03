/**
 * Shared DT7 test material.
 *
 * The specification is DT1's golden fixture, not a private one: an adaptation is
 * an ordinary V2 candidate, so the thing DT7 reflows has to be the same thing DT1
 * compiles. A private fixture would let the two drift and hide the interesting
 * failures — an element kind DT7 forgot to carry, a substrate note that only
 * appears in the real composition.
 */
import {
  FIXTURE_BRAND_KIT_V2,
  FIXTURE_BRIEF_V2,
  FIXTURE_REFERENCE_DIGEST_V2,
  fixtureDesignSpecV2,
  fixtureReferenceFactsV2,
  fixtureRgba8V2,
} from '@/lib/automation/studio/candidates/v2/__fixtures__/designSpecV2';
import {
  createDesignResolutionContextV2,
  type DesignResolutionContextV2,
} from '@/lib/automation/studio/grammar/designResolutionV2';
import {
  digestDesignCandidateSpecV2,
  parseDesignCandidateSpecV2,
  type DesignCandidateSpecV2,
  type StudioDigestV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import type { DesignRenderSampleV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';

export {
  FIXTURE_BRAND_KIT_V2,
  FIXTURE_BRIEF_V2,
  FIXTURE_REFERENCE_DIGEST_V2,
  fixtureDesignSpecV2,
};

export function deliveryContextV2(): DesignResolutionContextV2 {
  const digest = FIXTURE_REFERENCE_DIGEST_V2 as StudioDigestV2;
  return createDesignResolutionContextV2({
    kit: FIXTURE_BRAND_KIT_V2,
    referenceFacts: [[digest, fixtureReferenceFactsV2()]],
    referencePixels: [[digest, fixtureRgba8V2(24, 16, 4)]],
  });
}

export function parsedFixtureSpecV2(width = 800, height = 1_000): DesignCandidateSpecV2 {
  const spec = parseDesignCandidateSpecV2(fixtureDesignSpecV2(width, height));
  if (!spec) throw new Error('the DT1 fixture no longer parses');
  return spec;
}

export async function fixtureSpecDigestV2(spec: DesignCandidateSpecV2): Promise<StudioDigestV2> {
  return digestDesignCandidateSpecV2(spec);
}

/**
 * A deterministic, non-uniform render sample. Non-uniform because a flat buffer
 * makes several pixel evaluators trivially agree with themselves.
 */
export function deliveryRenderSampleV1(width: number, height: number, seed = 7): DesignRenderSampleV1 {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = ((y * width) + x) * 4;
      rgba[index] = (x * 3 + seed) % 256;
      rgba[index + 1] = (y * 5 + seed * 2) % 256;
      rgba[index + 2] = ((x ^ y) * 7 + seed) % 256;
      rgba[index + 3] = 255;
    }
  }
  return { width, height, rgba };
}
