import { describe, expect, it } from 'vitest';
import { markPhoto } from './mark';
import { chooseMark, validateArtwork, visibilityOptions, type ArtworkIdentity, type VisibilityOptions } from './visibility';
import type { Raster } from './contract';

const ids: [ArtworkIdentity, ArtworkIdentity] = [
  { variant: 'dark', name: 'operator-dark.png', sha256: 'd'.repeat(64) },
  { variant: 'light', name: 'operator-light.png', sha256: 'f'.repeat(64) },
];
const options = { anchor: 'top-left' as const, inset: 0, opacity: 65 };
const rule: VisibilityOptions = { minRatio: 1.6, regions: [
  { name: 'symbol', x: 0, y: 0, width: 16, height: 16 },
  { name: 'wordmark', x: 16, y: 0, width: 16, height: 16 },
] };
function solid(width: number, height: number, gray: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([gray, gray, gray, 255], i);
  return { width, height, data };
}
function art(gray: number): Raster {
  const image = solid(33, 16, gray);
  for (let y = 0; y < image.height; y++) image.data[(y * image.width + 32) * 4 + 3] = 0;
  return image;
}
const choose = (source: Raster, dark = art(0), light = art(255), opacity = 65) => chooseMark(source, dark, light, { ...options, opacity }, rule, ids);

describe('supplied mark visibility', () => {
  it.each([[0, 'light'], [255, 'dark']] as const)('selects the qualifying supplied original over gray %i', (gray, variant) => {
    const source = solid(40, 24, gray), dark = art(0), light = art(255), before = source.data.slice();
    const evidence = choose(source, dark, light);
    expect(evidence.selectedArtwork?.variant).toBe(variant);
    expect(evidence.candidates.map(candidate => candidate.regions.map(region => region.corePixels))).toEqual([[256, 256], [256, 256]]);
    const result = markPhoto(source, variant === 'dark' ? dark : light, options);
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const offset = (y * source.width + x) * 4;
      if (x >= 32 || y >= 16) expect(result.image.data.subarray(offset, offset + 4)).toEqual(before.subarray(offset, offset + 4));
    }
    expect(source.data).toEqual(before);
    const swapped = chooseMark(source, light, dark, options, rule, [ids[1], ids[0]]);
    expect(swapped.selectedArtwork).toEqual(evidence.selectedArtwork);
  });

  it('uses actual quantized output rather than unrounded compositing luminance', () => {
    const evidence = choose(solid(40, 24, 0));
    const byte = Math.round(255 * (1.055 * 0.65 ** (1 / 2.4) - 0.055));
    const quantizedLinear = ((byte / 255 + 0.055) / 1.055) ** 2.4;
    expect(evidence.candidates[1]!.score).toBeCloseTo((quantizedLinear + 0.05) / 0.05, 12);
    expect(evidence.candidates[1]!.score).not.toBeCloseTo((0.65 + 0.05) / 0.05, 6);
  });

  it('holds complementary disappearing whole regions, regardless of overall average', () => {
    const source = solid(40, 24, 0);
    for (let y = 0; y < 16; y++) for (let x = 16; x < 32; x++) source.data.set([255, 255, 255], (y * source.width + x) * 4);
    const evidence = choose(source);
    expect(evidence).toMatchObject({ selectedArtwork: null, reason: 'both-below-minimum' });
    expect(evidence.candidates.map(candidate => candidate.score)).toEqual([1, 1]);
  });

  it('ignores a tiny outlier but holds a region with 10 percent vanished support', () => {
    const source = solid(40, 24, 0), original = choose(source);
    source.data.set([255, 255, 255], 0);
    expect(choose(source).candidates[1]!.score).toBe(original.candidates[1]!.score);
    for (let i = 0; i < 26; i++) source.data.set([255, 255, 255], (Math.floor(i / 16) * source.width + i % 16) * 4);
    expect(choose(source)).toMatchObject({ selectedArtwork: null, reason: 'both-below-minimum' });
  });

  it('holds a qualifying absolute tie and ignores hidden RGB', () => {
    const dark = art(0), light = art(0);
    light.data.set([7, 80, 193, 0], 32 * 4);
    const evidence = choose(solid(40, 24, 255), dark, light);
    expect(evidence).toMatchObject({ selectedArtwork: null, reason: 'contrast-tie' });
    expect(evidence.candidates.every(candidate => candidate.eligible)).toBe(true);
    expect(evidence.candidates[0]!.score).toBe(evidence.candidates[1]!.score);
    expect(markPhoto(solid(40, 24, 255), dark, options).image).toEqual(markPhoto(solid(40, 24, 255), light, options).image);
  });

  it.each([
    [140, 239, 'contrast-tie', null, 0.02925779959915964],
    [143, 240, 'strongest-eligible-critical-region-score', 'dark', 0.031036496326343865],
  ] as const)('applies the absolute tie band on gray %i with light %i', (gray, lightGray, reason, selected, gap) => {
    const evidence = choose(solid(40, 24, gray), art(0), art(lightGray));
    expect(evidence.candidates.every(candidate => candidate.eligible)).toBe(true);
    expect(Math.abs(evidence.candidates[0]!.score! - evidence.candidates[1]!.score!)).toBeCloseTo(gap, 12);
    expect(evidence.reason).toBe(reason);
    expect(evidence.selectedArtwork?.variant ?? null).toBe(selected);
  });

  it('admits exact threshold equality and rejects a greater requested minimum', () => {
    const source = solid(40, 24, 0), score = choose(source).candidates[1]!.score!;
    expect(chooseMark(source, art(0), art(255), options, { ...rule, minRatio: score }, ids).selectedArtwork?.variant).toBe('light');
    expect(chooseMark(source, art(0), art(255), options, { ...rule, minRatio: score + 0.000001 }, ids).selectedArtwork).toBeNull();
  });

  it.each([0, 229])('holds all-transparent/translucent critical support at alpha %i', alpha => {
    const dark = art(0), light = art(255);
    for (let y = 0; y < 16; y++) for (let x = 16; x < 32; x++) {
      dark.data[(y * dark.width + x) * 4 + 3] = alpha;
      light.data[(y * light.width + x) * 4 + 3] = alpha;
    }
    expect(choose(solid(40, 24, 0), dark, light)).toMatchObject({ selectedArtwork: null, reason: 'insufficient-core-support' });
  });

  it('includes alpha 230 before opacity and requires 128 core pixels in each region', () => {
    const dark = art(0), light = art(255);
    for (let y = 0; y < 16; y++) for (let x = 16; x < 32; x++) {
      const alpha = y < 8 ? 230 : 229;
      dark.data[(y * dark.width + x) * 4 + 3] = alpha;
      light.data[(y * light.width + x) * 4 + 3] = alpha;
    }
    expect(choose(solid(40, 24, 0), dark, light).selectedArtwork?.variant).toBe('light');
    dark.data[(7 * dark.width + 31) * 4 + 3] = 229;
    light.data[(7 * light.width + 31) * 4 + 3] = 229;
    expect(choose(solid(40, 24, 0), dark, light).reason).toBe('insufficient-core-support');
  });

  it('holds low opacity and any transparent photo without assuming a backdrop', () => {
    expect(choose(solid(40, 24, 127), art(0), art(255), 1).selectedArtwork).toBeNull();
    const source = solid(40, 24, 0); source.data[source.data.length - 1] = 254;
    expect(choose(source)).toMatchObject({ reason: 'nonopaque-photo', selectedArtwork: null, candidates: [] });
    expect(choose(solid(10, 10, 0))).toMatchObject({ reason: 'placement-out-of-bounds', selectedArtwork: null });
  });

  it('reports the legacy coverage floor separately when regional contrast passes', () => {
    const source = solid(257, 100, 128), dark = solid(257, 100, 128), light = solid(257, 100, 128);
    for (let i = 3; i < dark.data.length; i += 4) { dark.data[i] = 1; light.data[i] = 1; }
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      dark.data.set([0, 0, 0, 255], (y * dark.width + x) * 4);
      light.data.set([255, 255, 255, 255], (y * light.width + x) * 4);
    }
    const evidence = chooseMark(source, dark, light, options, { ...rule, regions: [rule.regions[0]!] }, ids);
    expect(evidence).toMatchObject({ reason: 'insufficient-visible-change', selectedArtwork: null });
    expect(evidence.candidates.every(candidate => candidate.score! >= rule.minRatio && candidate.visibleChangedPixels === 256)).toBe(true);
  });

  it('rejects geometry and alpha differences, including noncritical coverage', () => {
    expect(() => validateArtwork(art(0), solid(34, 16, 255), rule)).toThrow('logo-dimensions-mismatch');
    const light = art(255); light.data[32 * 4 + 3] = 255; light.data[3] = 0;
    expect(() => validateArtwork(art(0), light, rule)).toThrow('logo-alpha-grid-mismatch');
    expect(() => validateArtwork(art(0), art(255), { ...rule, regions: [{ name: 'outside', x: 30, y: 0, width: 4, height: 16 }] })).toThrow('critical-region-out-of-bounds');
  });

  it.each([
    { minRatio: NaN }, { minRatio: Infinity }, { minRatio: 1 }, { minRatio: 21.01 }, { extra: true },
    { regions: [] }, { regions: Array(9).fill(rule.regions[0]) },
    { regions: [rule.regions[0], rule.regions[0]] },
    { regions: [rule.regions[0], { ...rule.regions[1], x: 15 }] },
    { regions: [{ ...rule.regions[0], x: -1 }] }, { regions: [{ ...rule.regions[0], width: 0 }] },
    { regions: [{ ...rule.regions[0], y: 0.1 }] }, { regions: [{ ...rule.regions[0], name: '<script>' }] },
    { regions: [{ ...rule.regions[0], extra: 1 }] },
  ])('rejects invalid visibility configuration %j', change => {
    expect(() => visibilityOptions({ ...rule, ...change })).toThrow();
  });
});
