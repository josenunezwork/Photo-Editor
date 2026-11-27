import { expect, it } from 'vitest';
import { measureProductReview, type ProductReviewRegion } from './productReviewMeasurements';
import type { Raster } from './layerProgramTypes';

it('does not flag preserved neutral highlights and dark details as old paint', () => {
  const width = 128, height = 128;
  const before: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const after: Raster = { ...before, data: before.data.slice() };
  const alpha = new Uint8Array(width * height).fill(255);
  for (let i = 0; i < alpha.length; i += 1) {
    const detail = (i % width) % 8 < 2;
    const value = detail ? ((i % width) % 2 ? 250 : 8) : 182;
    before.data.set([value, value, value, 255], i * 4);
    after.data.set(detail ? [value, value, value, 255] : [26, 60, 160, 255], i * 4);
  }
  const region: ProductReviewRegion = { product: alpha, compareSilhouette: false, landmarks: [], hardware: null,
    paint: { roi: { x: 0, y: 0, width, height }, alpha, band: alpha, reliable: true },
    target: [26, 60, 160], floor: null, groundedPeers: [] };
  expect(measureProductReview(before, after, 'paint', region).filter(fact => fact.concern)).toEqual([]);
});

it('retains bounded colour sampling while skipping full-mask measurements on 16 megapixels', () => {
  const width = 4000, height = 4000;
  const data = new Uint8Array(width * height * 4).fill(180);
  const image: Raster = { width, height, data };
  const mask = new Uint8Array(width * height).fill(255);
  const region: ProductReviewRegion = { product: mask, compareSilhouette: false, compareEdges: false, landmarks: [], hardware: mask,
    paint: { roi: { x: 0, y: 0, width, height }, alpha: mask, band: mask, reliable: true },
    target: [26, 60, 160], floor: null, groundedPeers: [] };
  const facts = measureProductReview(image, image, 'large', region);
  expect(facts.map(fact => fact.measurement)).toEqual(['hardware']);
});
