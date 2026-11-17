import { describe, expect, it } from 'vitest';
import { hashDistance, measurePhoto, type MeasurementPixels } from './photoMeasurements';

function image(pixel: (x: number, y: number) => readonly number[], width = 96, height = 64): MeasurementPixels {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...pixel(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
}
const texture = (x: number, y: number) => { const value = 110 + 60 * Math.sin(x / 3) + 30 * Math.cos(y / 5); return [value, value, value]; };

describe('display-resolution photo measurements', () => {
  it('measures Laplacian variance and distinguishes sharp texture from a soft field', () => {
    const sharp = measurePhoto(image(texture)), soft = measurePhoto(image(() => [100, 100, 100]));
    expect(sharp.sharpness).toBeGreaterThan(soft.sharpness + 15);
    expect(soft.sharpness).toBe(0);
    expect(soft.sharpnessRegion).toBe('centre-weighted');
    expect(soft.subject).toBeNull();
  });
  it('uses only the supplied subject matte and reports normalized area and placement', () => {
    const pixels = image((x, y) => x < 48 ? [120, 120, 120] : texture(x, y));
    const matte = new Uint8Array(96 * 64);
    for (let y = 8; y < 56; y++) for (let x = 8; x < 40; x++) matte[y * 96 + x] = 255;
    const subject = measurePhoto(pixels, matte);
    expect(subject.sharpness).toBe(0);
    expect(subject.sharpnessRegion).toBe('subject');
    expect(subject.subject?.area).toBeCloseTo(0.25);
    expect(subject.subject?.x).toBeCloseTo(0.25);
    expect(subject.subject?.y).toBeCloseTo(0.5);
    expect(subject.subject?.exposure?.mean).toBeCloseTo(120 / 255);
    expect(subject.subject?.exposure?.highlightsClipped).toBe(0);
    expect(measurePhoto(pixels).sharpness).toBeGreaterThan(subject.sharpness);
  });
  it('measures clipping fractions, mean and median instead of inferring exposure from a thumbnail', () => {
    const result = measurePhoto(image(x => x < 24 ? [0, 0, 0] : x < 48 ? [255, 255, 255] : [128, 128, 128]));
    expect(result.exposure.shadowsClipped).toBe(0.25);
    expect(result.exposure.highlightsClipped).toBe(0.25);
    expect(result.exposure.mean).toBeCloseTo(0.5, 2);
    expect(result.exposure.median).toBeCloseTo(128 / 255);
  });
  it('estimates high-frequency noise in flat regions', () => {
    let seed = 17;
    const noisy = image(() => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; const v = 128 + seed % 17 - 8; return [v, v, v]; });
    expect(measurePhoto(noisy).noise).toBeGreaterThan(1);
    expect(measurePhoto(image(() => [128, 128, 128])).noise).toBe(0);
  });
  it('reports a possible neutral-pixel colour cast without calling a saturated scene neutral', () => {
    const warm = measurePhoto(image(() => [148, 128, 118]));
    expect(warm.colourCast.red).toBeGreaterThan(0);
    expect(warm.colourCast.blue).toBeLessThan(0);
    expect(warm.colourCast.strength).toBeCloseTo(30 / 255);
    expect(measurePhoto(image(() => [255, 0, 0])).colourCast.strength).toBe(0);
  });
  it('keeps perceptual hashes close across a small exposure change and separates another structure', () => {
    const original = measurePhoto(image(texture));
    const adjusted = measurePhoto(image((x, y) => texture(x, y).map(v => v + 2)));
    const different = measurePhoto(image((x, y) => texture(y * 2, x * 3)));
    expect(hashDistance(original.hash, adjusted.hash)).toBeLessThanOrEqual(6);
    expect(hashDistance(original.hash, different.hash)).toBeGreaterThan(6);
    expect(hashDistance('invalid', original.hash)).toBe(64);
  });
  it('rejects invalid dimensions or a matte with a different frame', () => {
    expect(() => measurePhoto(image(texture), new Uint8Array(4))).toThrow();
  });
});

it('distinguishes bright luminance clipping from a saturated red subject', () => {
  const red = measurePhoto(image(() => [255, 40, 40]));
  expect(red.exposure.highlightsClipped).toBe(0);
});
