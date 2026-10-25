import { describe, expect, it } from 'vitest';

import { GENERAL_IMAGE_QUALIFICATION_FIXTURES, generalImageQualificationFixtureDigest } from './fixtures';
import { evaluateGeneralImageQualificationFixture } from './oracles';

describe('general image qualification fixtures', () => {
  it('freezes development and held-out fixtures for every prospective family', () => {
    expect(GENERAL_IMAGE_QUALIFICATION_FIXTURES).toHaveLength(6);
    expect(new Set(GENERAL_IMAGE_QUALIFICATION_FIXTURES.map(fixture => fixture.family))).toEqual(new Set(['exact-placement', 'masked-background-repair', 'selective-colour-alpha']));
    expect(new Set(GENERAL_IMAGE_QUALIFICATION_FIXTURES.map(fixture => fixture.variant))).toEqual(new Set(['development', 'held-out']));
    expect(generalImageQualificationFixtureDigest()).toBe('9461464f08efc0bd44c285920d6794b33e27cf8b209f97c1f3a7f82acbc6b332');
  });

  it('accepts only exact RGB, alpha, protected-pixel, and artifact bytes', () => {
    for (const fixture of GENERAL_IMAGE_QUALIFICATION_FIXTURES) {
      expect(evaluateGeneralImageQualificationFixture(fixture, fixture.expected)).toMatchObject({ passed: true, rgbError: 0, alphaError: 0, protectedPixelErrors: 0, artifactPixelErrors: 0 });
      const altered = { ...fixture.expected, rgba: new Uint8Array(fixture.expected.rgba) };
      altered.rgba[0] ^= 1;
      expect(evaluateGeneralImageQualificationFixture(fixture, altered).passed).toBe(false);
    }
  });
});
