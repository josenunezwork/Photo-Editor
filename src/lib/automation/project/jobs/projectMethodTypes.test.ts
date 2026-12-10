import { describe, expect, it } from 'vitest';
import { isMethodPersonFlagFailure, isMethodPointCutoutFailure, methodProductPointDigest } from './projectMethodTypes';

const digest = 'a'.repeat(64);

describe('point-fixable holds', () => {
  it('lets a click override the person-or-pet flag alone or beside an outline hold', () => {
    for (const failure of ['person-or-animal', 'not-separated; person-or-animal', 'low-contrast; person-or-animal',
      'more-than-one-product; person-or-animal']) {
      expect(isMethodPointCutoutFailure([failure]), failure).toBe(true);
      expect(isMethodPersonFlagFailure([failure]), failure).toBe(true);
      expect(methodProductPointDigest(JSON.stringify({ failures: [failure], pixelDigest: digest })), failure).toBe(digest);
    }
  });

  it('keeps every other hold the flag rides with, and leaves the old point holds as they were', () => {
    for (const failures of [['cropped-at-source-frame; person-or-animal'], ['no-subject; person-or-animal'], ['person-or-animal; incomplete-pair'],
      ['person-or-animal', 'margin-text'], ['overlay-text'], ['incomplete-pair'], ['cropped-at-source-frame']]) {
      expect(isMethodPointCutoutFailure(failures), failures.join('|')).toBe(false);
    }
    expect(isMethodPointCutoutFailure(['not-separated; local-object-model-unavailable'])).toBe(true);
    expect(isMethodPointCutoutFailure(['more-than-one-product'])).toBe(true);
    expect(isMethodPersonFlagFailure(['not-separated'])).toBe(false);
    expect(methodProductPointDigest(JSON.stringify({
      failures: ['person-or-animal'], pixelDigest: digest, failedCapability: { capabilityId: 'c', name: 'n', outputKind: 'subject-mask', code: 'x' },
    }))).toBeNull();
  });
});
