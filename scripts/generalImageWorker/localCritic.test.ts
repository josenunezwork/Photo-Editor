import { describe, expect, it } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageLocalCriticReport } from '@/lib/automation/generalImage/localCriticProtocol';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { generalImageFrameIntentOf, generalImageFramingRequested, runGeneralImageLocalCritic } from './localCritic';

const W = 120, H = 80;
function photo(width = W, height = H, seed = 11): Uint8Array {
  const bytes = new Uint8Array(width * height * 4);
  let state = seed;
  for (let i = 0; i < width * height; i++) {
    state = (state * 1103515245 + 12345) >>> 0;
    const x = i % width, y = (i - x) / width;
    // A smooth scene (sky to ground gradient, a dark object) with fine texture, so alignment and detail are both measurable.
    const object = (x - 0.58 * width) ** 2 + (y - 0.56 * height) ** 2 < (0.22 * height) ** 2 ? -60 : 0;
    const value = Math.round(90 + y * 96 / height + 25 * Math.sin(0.9 * x * 120 / width + 0.4 * y * 80 / height) + object + ((state >>> 16) % 9) - 4);
    bytes.set([Math.min(255, Math.max(0, value + 20)), Math.min(255, Math.max(0, value)), Math.min(255, Math.max(0, value - 25)), 255], i * 4);
  }
  return bytes;
}
const pixels = (bytes: Uint8Array, width = W, height = H): GeneralImagePixels => encodeGeneralImagePixels(width, height, bytes)!;
/** The photo drawn smaller inside a filled canvas: padding added by mistake, or a mat, border or letterbox asked for. */
function padded(source: Uint8Array, left: number, top: number, width: number, height: number, fill: readonly number[] = [255, 255, 255, 255], frameWidth = W, frameHeight = H): Uint8Array {
  const out = new Uint8Array(frameWidth * frameHeight * 4);
  for (let i = 0; i < frameWidth * frameHeight; i++) out.set(fill, i * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = Math.min(frameWidth - 1, Math.floor((x + 0.5) * frameWidth / width)), sy = Math.min(frameHeight - 1, Math.floor((y + 0.5) * frameHeight / height));
    out.set(source.subarray((sy * frameWidth + sx) * 4, (sy * frameWidth + sx) * 4 + 4), ((top + y) * frameWidth + left + x) * 4);
  }
  return out;
}
function rectMask(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(W * H * 4);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask.set([255, 255, 255, 255], (y * W + x) * 4);
  return mask;
}
/** Two-tone cells painted over a rectangle; `cellHeight` differing from `cellWidth` or 0 makes stripes. */
function paint(target: Uint8Array, width: number, x0: number, y0: number, x1: number, y1: number, light: readonly number[], dark: readonly number[], cellWidth: number, cellHeight = cellWidth): Uint8Array {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const on = (Math.floor(x / cellWidth) + (cellHeight === 0 ? 0 : Math.floor(y / cellHeight))) % 2 === 0;
    target.set(on ? [...light, 255] : [...dark, 255], (y * width + x) * 4);
  }
  return target;
}
/** The worker's own outside-region rule: restore the source outside the mask and keep source alpha. */
const restoreWith = (source: Uint8Array, mask: Uint8Array) => (candidate: GeneralImagePixels): GeneralImagePixels | null => {
  const bytes = decodeGeneralImagePixels(candidate)!;
  for (let offset = 0; offset < bytes.length; offset += 4) { if (mask[offset + 3] === 0) bytes.set(source.subarray(offset, offset + 4), offset); bytes[offset + 3] = source[offset + 3]!; }
  return encodeGeneralImagePixels(W, H, bytes);
};
const meanDifference = (a: Uint8Array, b: Uint8Array): number => { let sum = 0; for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!); return sum / (a.length / 4 * 3); };
const greyscale = (bytes: Uint8Array): Uint8Array => { const out = new Uint8Array(bytes.length); for (let i = 0; i < bytes.length; i += 4) { const l = Math.round(0.299 * bytes[i]! + 0.587 * bytes[i + 1]! + 0.114 * bytes[i + 2]!); out.set([l, l, l, bytes[i + 3]!], i); } return out; };
const roundTrip = (report: unknown) => expect(parseGeneralImageLocalCriticReport(JSON.parse(JSON.stringify(report)))).toEqual(report);

describe('local critic: frames', () => {
  it('crops a padded result back into place only when the request asked for no framing', () => {
    const source = photo(), result = padded(source, 12, 8, 96, 64);
    const before = meanDifference(result, source);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null, frameIntent: 'not-intended' })!;
    expect(outcome.report).toMatchObject({ verdict: 'clean', defects: ['frame'], repairs: ['frame-cropped'], measurements: { frameTop: 8, frameBottom: 8, frameLeft: 12, frameRight: 12 } });
    expect(meanDifference(decodeGeneralImagePixels(outcome.pixels)!, source)).toBeLessThan(before / 4);
    roundTrip(outcome.report);
  });

  it.each(['intended', 'unknown', undefined] as const)('leaves a requested or possibly requested frame alone and reports it uncertain (%s)', frameIntent => {
    // A white mat, a cinematic letterbox and a transparent pad all look like padding; only the request can tell them apart.
    const source = photo();
    for (const result of [padded(source, 12, 8, 96, 64), padded(source, 0, 10, W, 60, [0, 0, 0, 255]), padded(source, 0, 10, W, 60, [0, 0, 0, 0])]) {
      const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null, ...(frameIntent ? { frameIntent } : {}) })!;
      expect(outcome.report).toMatchObject({ verdict: 'uncertain', defects: expect.arrayContaining(['frame']), repairs: [] });
      expect(decodeGeneralImagePixels(outcome.pixels)).toEqual(result);
    }
  });

  it('crops transparent letterbox bands when framing was not asked for', () => {
    const source = photo(), result = padded(source, 0, 10, W, 60, [0, 0, 0, 0]);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null, frameIntent: 'not-intended' })!;
    expect(outcome.report.repairs).toEqual(['frame-cropped']);
    expect(outcome.report.measurements).toMatchObject({ frameTop: 10, frameBottom: 10, frameLeft: 0, frameRight: 0, alphaLostFraction: 0 });
  });

  it('leaves a new flat backdrop alone even when framing was not asked for', () => {
    const source = photo(), result = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) result.set([250, 250, 250, 255], i * 4);
    for (let y = 30; y < 62; y++) for (let x = 50; x < 92; x++) result.set(source.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), (y * W + x) * 4);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null, frameIntent: 'not-intended' })!;
    expect(outcome.report).toMatchObject({ repairs: [], defects: [] });
    expect(decodeGeneralImagePixels(outcome.pixels)).toEqual(result);
  });

  it('reads framing words in a prompt conservatively', () => {
    for (const prompt of ['Add a white border', 'put it on a mat', 'Frame the photo', 'cinematic letterbox bars', 'pad to square', 'Zoom out and give it room', 'add margin around the product', 'extend the canvas', 'outpaint the sky', 'reframe wider']) expect(generalImageFramingRequested(prompt)).toBe(true);
    for (const prompt of ['Make the sky bluer', 'Remove the person on the left', 'warm the skin tones', 'sharpen the bottle label']) expect(generalImageFramingRequested(prompt)).toBe(false);
  });
});

describe('local critic: painted checkerboards', () => {
  it('refuses a painted transparency checkerboard as broken', () => {
    const source = photo(), result = paint(source.slice(), W, 30, 20, 90, 60, [255, 255, 255], [204, 204, 204], 8);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null })!;
    expect(outcome.report.verdict).toBe('broken');
    expect(outcome.report.defects).toContain('checkerboard');
    expect(outcome.report.measurements.checkerFraction).toBeGreaterThan(0.15);
    expect(outcome.report.summary).toMatch(/checkerboard/);
    roundTrip(outcome.report);
  });

  it.each([
    ['navy and white stripes', [30, 50, 140], [200, 200, 200], 10],
    ['yellow and blue stripes', [230, 200, 40], [40, 90, 200], 12],
    ['a brown and green fence', [150, 110, 70], [60, 120, 40], 8],
  ] as const)('does not refuse a black-and-white conversion of %s', (_name, a, b, period) => {
    const width = 600, height = 400, source = paint(photo(width, height), width, 0, 0, width, 60, a, b, period, 0);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source, width, height), result: pixels(greyscale(source), width, height), mask: null })!;
    expect(outcome.report.verdict).not.toBe('broken');
  });

  it('does not refuse painted-grey stripes or a two-tone tiled floor in other greys', () => {
    const stripes = paint(photo().slice(), W, 0, 0, W, H, [255, 255, 255], [204, 204, 204], 8, 0);
    expect(runGeneralImageLocalCritic({ source: pixels(photo()), result: pixels(stripes), mask: null })!.report.defects).not.toContain('checkerboard');
    const floor = paint(photo().slice(), W, 0, 30, W, H, [180, 180, 180], [120, 120, 120], 10);
    expect(runGeneralImageLocalCritic({ source: pixels(photo()), result: pixels(floor), mask: null })!.report.verdict).not.toBe('broken');
  });

  it('reports a small painted checker as uncertain, not broken', () => {
    const source = photo(), result = source.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const offset = (y * W + x) * 4; result.set([source[offset + 2]!, source[offset + 1]!, source[offset]!, 255], offset); }
    paint(result, W, 0, 0, 24, 8, [255, 255, 255], [204, 204, 204], 4);
    const outcome = runGeneralImageLocalCritic({ source: pixels(source), result: pixels(result), mask: null })!;
    expect(outcome.report).toMatchObject({ verdict: 'uncertain', defects: expect.arrayContaining(['checkerboard']) });
  });
});

describe('local critic: whole frame and outside the region', () => {
  it.each([
    ['not-intended', 'broken', ['blank']],
    ['intended', 'clean', []],
    ['unknown', 'uncertain', ['blank']],
    [undefined, 'uncertain', ['blank']],
  ] as const)('checks a flat result with %s fill intent', (flatFillIntent, verdict, defects) => {
    const result = pixels(new Uint8Array(W * H * 4).fill(255));
    const outcome = runGeneralImageLocalCritic({ source: pixels(photo()), result, mask: null, ...(flatFillIntent ? { flatFillIntent } : {}) })!;
    expect(outcome.report).toMatchObject({ verdict, defects, repairs: [] });
    expect(outcome.pixels).toEqual(result);
    roundTrip(outcome.report);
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
    expect(decodeGeneralImagePixels(outcome.pixels)![0]).toBe(source[0]);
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

describe('local critic at draft size', () => {
  it('measures a 3.8 MP result on a sampled copy, crops at full resolution and stays fast', () => {
    const width = 2400, height = 1600, source = photo(width, height);
    const result = padded(source, 96, 64, 2208, 1472, [255, 255, 255, 255], width, height);
    const started = performance.now();
    const outcome = runGeneralImageLocalCritic({ source: pixels(source, width, height), result: pixels(result, width, height), mask: null, frameIntent: 'not-intended' })!;
    const elapsed = performance.now() - started;
    expect(outcome.report.measurements).toMatchObject({ analysisScale: 2, frameTop: 64, frameBottom: 64, frameLeft: 96, frameRight: 96 });
    expect(meanDifference(decodeGeneralImagePixels(outcome.pixels)!, source)).toBeLessThan(meanDifference(result, source) / 4);
    const checkered = paint(source.slice(), width, 600, 400, 1800, 1200, [255, 255, 255], [204, 204, 204], 16);
    expect(runGeneralImageLocalCritic({ source: pixels(source, width, height), result: pixels(checkered, width, height), mask: null })!.report.verdict).toBe('broken');
    // A generous bound for a shared machine; the real-photo measurement is in the lane report.
    expect(elapsed).toBeLessThan(3000);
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

describe('generalImageFrameIntentOf', () => {
  it('reads English framing words as intended and other English as not intended', () => {
    expect(generalImageFrameIntentOf('add a white border')).toBe('intended');
    expect(generalImageFrameIntentOf('make it warmer')).toBe('not-intended');
  });
  it('never treats a prompt in another script or with accented words as not intended', () => {
    expect(generalImageFrameIntentOf('añade un marco blanco')).toBe('unknown');
    expect(generalImageFrameIntentOf('白い枠を追加')).toBe('unknown');
  });
});
