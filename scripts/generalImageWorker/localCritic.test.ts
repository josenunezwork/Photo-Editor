import { describe, expect, it } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageLocalCriticReport } from '@/lib/automation/generalImage/localCriticProtocol';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { runGeneralImageLocalCritic } from './localCritic';

const W = 120, H = 80;
function photo(): Uint8Array {
  const bytes = new Uint8Array(W * H * 4);
  let state = 11;
  for (let i = 0; i < W * H; i++) {
    state = (state * 1103515245 + 12345) >>> 0;
    const x = i % W, y = (i - x) / W;
    // A smooth scene (sky to ground gradient, a dark object) with fine texture, so alignment and detail are both measurable.
    const object = (x - 70) ** 2 + (y - 45) ** 2 < 300 ? -60 : 0;
    const value = Math.round(90 + y * 1.2 + 25 * Math.sin(0.9 * x + 0.4 * y) + object + ((state >>> 16) % 9) - 4);
    bytes.set([Math.min(255, Math.max(0, value + 20)), Math.min(255, Math.max(0, value)), Math.min(255, Math.max(0, value - 25)), 255], i * 4);
  }
  return bytes;
}
const pixels = (bytes: Uint8Array): GeneralImagePixels => encodeGeneralImagePixels(W, H, bytes)!;
/** The photo drawn smaller inside a white canvas, the padding an image model adds when its output shape differs. */
function padded(source: Uint8Array, left: number, top: number, width: number, height: number, fill: readonly number[] = [255, 255, 255, 255]): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) out.set(fill, i * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = Math.min(W - 1, Math.floor((x + 0.5) * W / width)), sy = Math.min(H - 1, Math.floor((y + 0.5) * H / height));
    out.set(source.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), ((top + y) * W + left + x) * 4);
  }
  return out;
}
function rectMask(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(W * H * 4);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask.set([255, 255, 255, 255], (y * W + x) * 4);
  return mask;
}
/** The worker's own outside-region rule: restore the source outside the mask and keep source alpha. */
const restoreWith = (source: Uint8Array, mask: Uint8Array) => (candidate: GeneralImagePixels): GeneralImagePixels | null => {
  const bytes = decodeGeneralImagePixels(candidate)!;
  for (let offset = 0; offset < bytes.length; offset += 4) { if (mask[offset + 3] === 0) bytes.set(source.subarray(offset, offset + 4), offset); bytes[offset + 3] = source[offset + 3]!; }
  return encodeGeneralImagePixels(W, H, bytes);
};
const meanDifference = (a: Uint8Array, b: Uint8Array): number => { let sum = 0; for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!); return sum / (a.length / 4 * 3); };
const roundTrip = (report: unknown) => expect(parseGeneralImageLocalCriticReport(JSON.parse(JSON.stringify(report)))).toEqual(report);

describe('local critic', () => {
  it('crops a padded result back into place and reports the measured bands', () => {
    const source = photo(), result = padded(source, 12, 8, 96, 64);
    const before = meanDifference(result, source);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null })!;
    expect(outcome.report.defects).toContain('frame');
    expect(outcome.report.repairs).toEqual(['frame-cropped']);
    expect(outcome.report.verdict).not.toBe('broken');
    expect(outcome.report.measurements).toMatchObject({ frameTop: 8, frameBottom: 8, frameLeft: 12, frameRight: 12 });
    const repaired = decodeGeneralImagePixels(outcome.pixels)!;
    expect(meanDifference(repaired, source)).toBeLessThan(before / 4);
    roundTrip(outcome.report);
  });

  it('crops transparent letterbox bands too, and keeps a stretched letterbox that still lines up', () => {
    const source = photo(), result = padded(source, 0, 10, W, 60, [0, 0, 0, 0]);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null })!;
    expect(outcome.report.repairs).toEqual(['frame-cropped']);
    expect(outcome.report.measurements).toMatchObject({ frameTop: 10, frameBottom: 10, frameLeft: 0, frameRight: 0 });
    expect(outcome.report.measurements.alphaLostFraction).toBe(0);
  });

  it('leaves a new flat backdrop alone: edge bands that are not a scaled photo are content', () => {
    const source = photo(), result = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) result.set([250, 250, 250, 255], i * 4);
    for (let y = 30; y < 62; y++) for (let x = 50; x < 92; x++) result.set(source.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), (y * W + x) * 4);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null })!;
    expect(outcome.report.repairs).toEqual([]);
    expect(outcome.report.defects).toEqual([]);
    expect(outcome.report.measurements.frameLeft).toBeGreaterThan(0);
    expect(decodeGeneralImagePixels(outcome.pixels)).toEqual(result);
  });

  it('refuses a painted transparency checkerboard as broken', () => {
    const source = photo(), result = source.slice();
    for (let y = 20; y < 60; y++) for (let x = 30; x < 90; x++) { const light = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0; result.set(light ? [255, 255, 255, 255] : [204, 204, 204, 255], (y * W + x) * 4); }
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null })!;
    expect(outcome.report.verdict).toBe('broken');
    expect(outcome.report.defects).toContain('checkerboard');
    expect(outcome.report.measurements.checkerFraction).toBeGreaterThan(0.15);
    expect(outcome.report.summary).toMatch(/checkerboard/);
    roundTrip(outcome.report);
  });

  it('refuses a blank frame as broken', () => {
    const source = photo(), result = new Uint8Array(W * H * 4).fill(128);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null })!;
    expect(outcome.report.verdict).toBe('broken');
    expect(outcome.report.defects).toContain('blank');
  });

  it('measures and restores a change outside the region, keeping a colour cast open for review', () => {
    const source = photo(), mask = rectMask(40, 20, 80, 60), result = source.slice();
    for (let offset = 0; offset < result.length; offset += 4) result[offset] = Math.min(255, result[offset]! + 30);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: pixels(mask), restore: restoreWith(source, mask) })!;
    expect(outcome.report.defects).toEqual(expect.arrayContaining(['outside-change', 'cast-drift']));
    expect(outcome.report.repairs).toEqual(['outside-restored']);
    expect(outcome.report.verdict).toBe('uncertain');
    expect(outcome.report.measurements.outsideChangedFraction).toBeGreaterThan(0.5);
    expect(outcome.report.measurements.outsideCastDrift).toBeGreaterThan(20);
    const final = decodeGeneralImagePixels(outcome.pixels)!;
    expect(final[0]).toBe(source[0]);
    roundTrip(outcome.report);
  });

  it('measures lost detail outside the region', () => {
    const source = photo(), mask = rectMask(40, 20, 80, 60), result = source.slice();
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) for (let c = 0; c < 3; c++) {
      let sum = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += source[((y + dy) * W + x + dx) * 4 + c]!;
      result[(y * W + x) * 4 + c] = Math.round(sum / 9);
    }
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: pixels(mask), restore: restoreWith(source, mask) })!;
    expect(outcome.report.defects).toContain('softness');
    expect(outcome.report.measurements.outsideDetailRatio).toBeLessThan(0.7);
    expect(outcome.report.verdict).toBe('uncertain');
  });

  it('calls a stray change outside the region clean once it is restored', () => {
    const source = photo(), mask = rectMask(40, 20, 80, 60), result = source.slice();
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) result.set([0, 255, 0, 255], (y * W + x) * 4);
    for (let y = 20; y < 60; y++) for (let x = 40; x < 80; x++) result.set([255 - source[(y * W + x) * 4]!, 90, 40, 255], (y * W + x) * 4);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: pixels(mask), restore: restoreWith(source, mask) })!;
    expect(outcome.report.repairs).toEqual(['outside-restored']);
    expect(outcome.report.verdict).toBe('clean');
  });

  it('calls an ordinary edit clean and returns its pixels unchanged', () => {
    const source = photo(), result = source.slice();
    for (let y = 20; y < 60; y++) for (let x = 40; x < 80; x++) { const offset = (y * W + x) * 4; result.set([source[offset + 2]!, source[offset + 1]!, source[offset]!, 255], offset); }
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null })!;
    expect(outcome.report).toMatchObject({ verdict: 'clean', defects: [], repairs: [] });
    expect(decodeGeneralImagePixels(outcome.pixels)).toEqual(result);
    roundTrip(outcome.report);
  });

  it('declines results it cannot read at the source size', () => {
    const source = photo();
    expect(runGeneralImageLocalCritic({ source: pixels(source), result: encodeGeneralImagePixels(W / 2, H, new Uint8Array(W / 2 * H * 4))!, mask: null })).toBeNull();
  });
});

describe('local critic report parser', () => {
  it('refuses an unknown defect, a broken verdict without a defect and non-finite numbers', () => {
    const report = { verdict: 'clean', defects: [], repairs: [], measurements: { changedFraction: 0.1 }, summary: 'ok' };
    expect(parseGeneralImageLocalCriticReport(report)).toEqual(report);
    expect(parseGeneralImageLocalCriticReport({ ...report, defects: ['smudge'] })).toBeNull();
    expect(parseGeneralImageLocalCriticReport({ ...report, verdict: 'broken' })).toBeNull();
    expect(parseGeneralImageLocalCriticReport({ ...report, measurements: { changedFraction: Number.NaN } })).toBeNull();
    expect(parseGeneralImageLocalCriticReport({ ...report, extra: 1 })).toBeNull();
  });
});
