import { afterEach, describe, expect, it, vi } from 'vitest';
import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { measurePhoto, PHOTO_FACE_EVIDENCE_VERSION, type MeasurementPixels } from './photoMeasurements';
import { hashDistance } from './photoHashDistance';
import { measurePhotoMessage, type PhotoMeasurementWorkerRequest, type PhotoSubjectAnalyzer } from './photoMeasurementWorker';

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

describe('measurePhotoMessage worker fast path and parity', () => {
  afterEach(() => vi.unstubAllGlobals());

  function syntheticProductFrame(width: number, height: number): Uint8ClampedArray {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inBox = x >= Math.floor(width * 0.25) && x < Math.floor(width * 0.75) && y >= Math.floor(height * 0.2) && y < Math.floor(height * 0.8);
      if (inBox) {
        data[i] = 55 + ((x * 7 + y * 3) & 63);
        data[i + 1] = 90 + ((x * 5 + y * 11) & 63);
        data[i + 2] = 120 + ((x * 3 + y * 7) & 63);
      } else {
        data[i] = 242; data[i + 1] = 242; data[i + 2] = 240;
      }
      data[i + 3] = 255;
    }
    return data;
  }

  function legacyTwoPassReference(full: MeasurementPixels, small: MeasurementPixels, subject?: { faceDetected: boolean | null; matte: Uint8Array | null }) {
    const working = plainBackgroundCutout({ width: small.width, height: small.height, data: new Uint8Array(small.data.buffer, small.data.byteOffset, small.data.byteLength) });
    let matte: Uint8Array | undefined;
    if (working) {
      matte = new Uint8Array(full.width * full.height);
      for (let y = 0; y < full.height; y++) for (let x = 0; x < full.width; x++) {
        matte[y * full.width + x] = working[Math.min(small.height - 1, Math.floor(y * small.height / full.height)) * small.width + Math.min(small.width - 1, Math.floor(x * small.width / full.width))];
      }
    }
    let evidence = measurePhoto(full, matte, 'plain-background');
    if (subject) {
      if (subject.matte) evidence = measurePhoto(full, subject.matte, 'local-segmentation');
      evidence = { ...evidence, faceDetected: subject.faceDetected, faceVersion: PHOTO_FACE_EVIDENCE_VERSION };
    }
    return evidence;
  }

  function stubCanvasAndBitmap(fullW: number, fullH: number, fullData: Uint8ClampedArray, smallData: Uint8ClampedArray) {
    const stats = { canvases: [] as Array<{ width: number; height: number }>, closed: 0 };
    vi.stubGlobal('createImageBitmap', async (_file: Blob, opts: { resizeWidth: number; resizeHeight: number }) => ({
      width: opts.resizeWidth, height: opts.resizeHeight, close() { stats.closed++; },
    }));
    vi.stubGlobal('OffscreenCanvas', class {
      constructor(readonly width: number, readonly height: number) { stats.canvases.push({ width, height }); }
      getContext() {
        const w = this.width, h = this.height;
        const src = w === fullW && h === fullH ? fullData : smallData;
        return { drawImage() {}, getImageData: () => ({ width: w, height: h, data: new Uint8ClampedArray(src) }) };
      }
    });
    return stats;
  }

  it('skips the plain-background pass when analyzeSubject returns a matte and stays bit-identical to the legacy two-pass reference', async () => {
    const fullW = 96, fullH = 64, smallW = Math.round(fullW / 3), smallH = Math.round(fullH / 3);
    const fullData = syntheticProductFrame(fullW, fullH);
    const smallData = syntheticProductFrame(smallW, smallH);
    const subjectMatte = new Uint8Array(fullW * fullH);
    for (let y = 12; y < 52; y++) for (let x = 24; x < 72; x++) subjectMatte[y * fullW + x] = 255;

    const request: PhotoMeasurementWorkerRequest = { kind: 'photo-measurement', file: new Blob(['synthetic']), width: fullW, height: fullH, subject: true };

    // Case 1: analyzeSubject returns a matte -> skips 1/3-scale plain-background canvas completely.
    const statsWithMatte = stubCanvasAndBitmap(fullW, fullH, fullData, smallData);
    const withMatteAnalyzer: PhotoSubjectAnalyzer = async () => ({ faceDetected: true, matte: subjectMatte });
    const withMatte = await measurePhotoMessage(request, withMatteAnalyzer);
    expect('evidence' in withMatte).toBe(true);
    expect(statsWithMatte.canvases).toEqual([{ width: fullW, height: fullH }]);
    expect(statsWithMatte.closed).toBe(1);
    const refWithMatte = legacyTwoPassReference({ width: fullW, height: fullH, data: fullData }, { width: smallW, height: smallH, data: smallData }, { faceDetected: true, matte: subjectMatte });
    expect('evidence' in withMatte && withMatte.evidence).toEqual(refWithMatte);

    // Case 2: analyzeSubject returns null matte -> falls back to plain-background cutout and stays bit-identical.
    const statsFallback = stubCanvasAndBitmap(fullW, fullH, fullData, smallData);
    const fallback = await measurePhotoMessage(request, async () => ({ faceDetected: false, matte: null }));
    expect('evidence' in fallback).toBe(true);
    expect(statsFallback.canvases).toEqual([{ width: fullW, height: fullH }, { width: smallW, height: smallH }]);
    expect(statsFallback.closed).toBe(1);
    const refFallback = legacyTwoPassReference({ width: fullW, height: fullH, data: fullData }, { width: smallW, height: smallH, data: smallData }, { faceDetected: false, matte: null });
    expect('evidence' in fallback && fallback.evidence).toEqual(refFallback);
    expect('evidence' in fallback && fallback.evidence.subject?.method).toBe('plain-background');

    // Case 3: no analyzer (plain run) -> runs plain-background cutout and stays bit-identical.
    const statsPlain = stubCanvasAndBitmap(fullW, fullH, fullData, smallData);
    const plain = await measurePhotoMessage({ ...request, subject: false });
    expect('evidence' in plain).toBe(true);
    expect(statsPlain.canvases).toEqual([{ width: fullW, height: fullH }, { width: smallW, height: smallH }]);
    expect(statsPlain.closed).toBe(1);
    const refPlain = legacyTwoPassReference({ width: fullW, height: fullH, data: fullData }, { width: smallW, height: smallH, data: smallData });
    expect('evidence' in plain && plain.evidence).toEqual(refPlain);
  });
});
