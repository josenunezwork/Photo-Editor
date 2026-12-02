import { expect, it } from 'vitest';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { facetPosition, fitSilhouetteFacet, partitionSilhouetteFacets, renderSilhouetteFacet } from './silhouetteFacetPartition';

const size = { width: 1, height: 1 };
const identity = (n: number) => n;
const low = [42, 64, 77], high = [199, 210, 215];

function fixture(pattern: 'curve' | 'interrupted' | 'intact' | 'double' | 'unmatched' | 'notch') {
  const width = 76, height = 61;
  const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: new Uint8Array(width * height * 4) };
  const truth = crop.data.slice(), excluded = new Uint8Array(width * height);
  const bounds = { x0: 25, x1: 48, y0: 17, y1: pattern === 'notch' ? 30 : 49 };
  for (let i = 0; i < excluded.length; i++) {
    const x = i % width, y = Math.floor(i / width);
    const edge = pattern === 'notch' ? 30.5 : 27 + 0.09 * (x - 25) + 0.005 * (x - 25) ** 2
      + (pattern === 'unmatched' && x > bounds.x1 ? 6 : 0);
    const fraction = Math.min(1, Math.max(0, y - edge + 0.5));
    for (let c = 0; c < 3; c++) {
      const a = SRGB8_TO_LINEAR[low[c]!]!, b = SRGB8_TO_LINEAR[high[c]!]!;
      truth[i * 4 + c] = pattern === 'double' && y > 39 ? low[c]! : encodeLinear(a * (1 - fraction) + b * fraction);
    }
    truth[i * 4 + 3] = 255;
    const hole = x >= bounds.x0 && x <= bounds.x1 && y >= bounds.y0 && y <= bounds.y1;
    const inMask = hole && (pattern !== 'interrupted' || x < 30 || x > 45);
    if (inMask) excluded[i] = y === 21 && x === 29 ? 128 : 255;
    crop.data.set(inMask && pattern !== 'intact' ? [...high, 255] : truth.subarray(i * 4, i * 4 + 4), i * 4);
  }
  return { crop, truth, excluded, bounds };
}

it('continues a curved boundary and isolates each fill except in its antialiased pixel footprint', () => {
  const { crop, excluded, bounds, truth } = fixture('curve');
  const curve = fitSilhouetteFacet(crop, excluded, bounds, size);
  expect(curve).not.toBeNull();
  expect(curve!.startSlope).toBeLessThan(curve!.endSlope);
  const [subjectMask, backdropMask] = partitionSilhouetteFacets(crop, excluded, curve!, identity, identity, 1, 1);
  const after = renderSilhouetteFacet(crop, excluded, curve!, identity, identity, 1, 1);
  let interior = 0, mixed = 0, error = 0;
  for (let i = 0; i < excluded.length; i++) {
    if (excluded[i] !== 255) {
      expect(subjectMask[i]! + backdropMask[i]!).toBe(0);
      expect(after.data.subarray(i * 4, i * 4 + 4)).toEqual(crop.data.subarray(i * 4, i * 4 + 4));
      continue;
    }
    const edge = facetPosition(curve!, i % crop.width);
    expect(subjectMask[i]! + backdropMask[i]!).toBe(255);
    if (subjectMask[i] && backdropMask[i]) {
      mixed++;
      expect(Math.abs(Math.floor(i / crop.width) - edge)).toBeLessThan(0.5);
    } else {
      interior++;
    }
    for (let c = 0; c < 3; c++) error += Math.abs(after.data[i * 4 + c]! - truth[i * 4 + c]!);
  }
  expect(mixed).toBeGreaterThan(0);
  expect(error / (3 * (mixed + interior))).toBeLessThan(2);
});

it('requires two clean exterior witnesses, an interrupted edge and a connected crossing', () => {
  const cases = ['curve', 'notch', 'intact', 'interrupted', 'double', 'unmatched'] as const;
  const models = cases.map(pattern => {
    const { crop, excluded, bounds } = fixture(pattern);
    return fitSilhouetteFacet(crop, excluded, bounds, size);
  });
  const triggered = models.filter(Boolean).length;
  const adversarialRejected = models.slice(2).filter(model => !model).length;
  console.log('fitSilhouetteFacet', { reached: cases.length, triggered, adversarialRejected });
  expect(triggered).toBe(2);
  expect(adversarialRejected).toBe(4);
});
