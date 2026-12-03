import { expect, it } from 'vitest';
import { reviewCatalogueSegmentation } from './segmentationReview';
import { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';

const clean = { method: 'plain-background' as const, sanity: { sane: true, reason: null, coverage: 0.3, borderContact: 0 },
  sourceBorderContact: 0, featureless: true, hasSweep: true, contrast: null };

it('withholds even an ideal contrast silhouette from automatic catalogue qualification', () => {
  expect(reviewCatalogueSegmentation({ ...clean, method: 'contrast' })).toEqual({
    segmentationStatus: 'uncertain', segmentationReason: 'contrast-subject-needs-check',
  });
});
it('keeps qualified plain-background and portrait estimates working', () => {
  for (const method of ['plain-background', 'portrait'] as const) {
    expect(reviewCatalogueSegmentation({ ...clean, method }).segmentationStatus).toBe('ok');
  }
});
it('retains measured sanity and frame-contact reasons', () => {
  expect(reviewCatalogueSegmentation({ ...clean, sanity: { ...clean.sanity, sane: false, reason: 'inverted' } })).toEqual({
    segmentationStatus: 'uncertain', segmentationReason: 'inverted',
  });
  expect(reviewCatalogueSegmentation({ ...clean, sourceBorderContact: 0.14 })).toEqual({
    segmentationStatus: 'uncertain', segmentationReason: 'cropped-at-source-frame:0.140',
  });
});

it('keeps the existing clutter warning and studio-sweep exception for person estimates', () => {
  const contrast = { measured: true, edgeRatio: 2, boundaryGradient: 30, ringGradient: 12, colourOverlap: 0.45 };
  const busy = { ...clean, method: 'portrait' as const, featureless: false, hasSweep: false, contrast };
  expect(reviewCatalogueSegmentation(busy)).toEqual({
    segmentationStatus: 'uncertain', segmentationReason: 'cluttered-surroundings:grad=12.0,overlap=0.45',
    holdReason: LIFESTYLE_SOURCE_HOLD,
  });
  expect(reviewCatalogueSegmentation({ ...busy, hasSweep: true }).segmentationStatus).toBe('ok');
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
  expect(reviewCatalogueSegmentation({ ...room, method: 'plain-background', hasSweep: true }))
    .not.toHaveProperty('holdReason');
  expect(reviewCatalogueSegmentation({ ...room, featureless: true }))
    .not.toHaveProperty('holdReason');
});

it('flags multi-product scenes explicitly as needs-a-check:more-than-one-product', () => {
  expect(reviewCatalogueSegmentation({
    ...clean,
    method: 'none',
    sanity: { sane: false, reason: null, coverage: 0, borderContact: 1 },
    sourceBorderContact: 1,
    refusalReason: 'more-than-one-product',
  })).toEqual({
    segmentationStatus: 'uncertain',
    segmentationReason: 'needs-a-check:more-than-one-product',
  });
});


it.each(['plain-background', 'portrait'] as const)('never qualifies a low-confidence %s matte despite clean geometric checks', method => {
  expect(reviewCatalogueSegmentation({ ...clean, method, matteConfidence: 'low' })).toEqual({
    segmentationStatus: 'uncertain', segmentationReason: 'subject-matte-needs-check',
  });
  expect(reviewCatalogueSegmentation({ ...clean, method, matteConfidence: 'high' }).segmentationStatus).toBe('ok');
});
