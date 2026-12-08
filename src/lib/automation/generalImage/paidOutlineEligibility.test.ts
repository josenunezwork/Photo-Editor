import { describe, expect, it } from 'vitest';
import { paidOutlineEligible } from './paidOutlineEligibility';

describe('paidOutlineEligible', () => {
  it.each([
    // Free outline tried and failed on an opaque, quiet photo.
    [['not-separated'], 'plain-background', true],
    [['no-subject'], 'contrast', true],
    [['mask covers 0.0012 of the frame (< 0.002)'], 'plain-background', true],
    [['not-separated; model-unsure'], 'local-object-model', true],
    [['no-subject; edge-disagreement'], 'local-object-model', true],
    [['not-separated; implausible-subject-size'], 'local-object-model', true],
    [['not-separated; contradicts-classical-mask'], 'local-object-model', true],
    [['not-separated'], undefined, true],
    // Not an outline problem.
    [['not-separated; person-or-animal'], 'local-object-model', false],
    [['more-than-one-product'], 'plain-background', false],
    [['cropped-at-source-frame'], 'plain-background', false],
    // The free route has not answered yet.
    [['not-separated; local-object-model-unavailable'], 'local-object-model', false],
    [['not-separated; local-segmenter-unavailable'], 'sam31-text', false],
    // Routes a paid outline never answers.
    [['not-separated'], 'busy-scene', false],
    [['not-separated'], 'mark-evidence', false],
    [['no-subject'], 'source-alpha', false],
    // A capability's own refusal, and holds that are not about the subject at all.
    [['capability-subject-mask:edge-disagreement'], 'capability-subject-mask', false],
    [['not-separated', 'logo-differs'], 'plain-background', false],
    [[], 'plain-background', false],
  ] as const)('%j on %s -> %s', (failures, route, expected) => {
    expect(paidOutlineEligible(failures, route)).toBe(expected);
  });
});
