import { expect, it } from 'vitest';
import { reviewCatalogueSegmentation } from './segmentationReview';
import { GROUND_NOT_PLAIN_HOLD, LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';

const clean = { method: 'plain-background' as const, sanity: { sane: true, reason: null, coverage: 0.3, borderContact: 0 },
  sourceBorderContact: 0, featureless: true, hasSweep: true, contrast: null };

it('withholds even an ideal contrast silhouette from automatic catalogue qualification', () => {
  expect(reviewCatalogueSegmentation({ ...clean, method: 'contrast' })).toEqual({
    segmentationStatus: 'uncertain', segmentationReason: 'contrast-subject-needs-check',
  });
});
it('retains measured sanity and frame-contact reasons', () => {
  expect(reviewCatalogueSegmentation({ ...clean, sanity: { ...clean.sanity, sane: false, reason: 'inverted' } })).toEqual({
    segmentationStatus: 'uncertain', segmentationReason: 'inverted',
  });
  expect(reviewCatalogueSegmentation({ ...clean, sourceBorderContact: 0.14 })).toEqual({
    segmentationStatus: 'uncertain', segmentationReason: 'cropped-at-source-frame:0.140',
  });
});

it('records room-scene evidence alongside an existing person cutout hold', () => {
  const room = {
    ...clean, method: 'portrait' as const, matteConfidence: 'low' as const, featureless: false,
    hasSweep: false, hasPerson: true,
  };
  expect(reviewCatalogueSegmentation(room)).toMatchObject({
    segmentationStatus: 'uncertain', segmentationReason: 'subject-matte-needs-check',
    holdReason: LIFESTYLE_SOURCE_HOLD,
  });
  // A table and a wall are no scene: without a person the photo stays held, for its ground.
  expect(reviewCatalogueSegmentation({ ...room, hasPerson: false, busyScene: { variedBackdrop: true, contrastFrameContact: null, studioBorder: false } }))
    .toMatchObject({ segmentationStatus: 'uncertain', holdReason: GROUND_NOT_PLAIN_HOLD });
  expect(reviewCatalogueSegmentation({ ...room, method: 'plain-background', hasSweep: true }))
    .not.toHaveProperty('holdReason');
  expect(reviewCatalogueSegmentation({ ...room, featureless: true }))
    .not.toHaveProperty('holdReason');
});

it.each(['plain-background', 'portrait'] as const)('never qualifies a low-confidence %s matte despite clean geometric checks', method => {
  expect(reviewCatalogueSegmentation({ ...clean, method, matteConfidence: 'low' })).toEqual({
    segmentationStatus: 'uncertain', segmentationReason: 'subject-matte-needs-check',
  });
  expect(reviewCatalogueSegmentation({ ...clean, method, matteConfidence: 'high' }).segmentationStatus).toBe('ok');
});
