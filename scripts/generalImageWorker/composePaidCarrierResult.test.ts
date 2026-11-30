import { expect, it } from 'vitest';
import { compositeWithInwardMaskLock, detectBoundarySpillDiscontinuity } from '@/lib/automation/generalImage/pixelLock';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { registerGeminiCarrierFrame } from './geminiFrameMapping';

const width = 256, height = 256;
const mask = new Uint8Array(width * height * 4);
for (let y = 96; y < 160; y++) mask.fill(255, (y * width + 96) * 4, (y * width + 160) * 4);

function raster(pixel: (x: number, y: number) => readonly number[]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set(pixel(x, y), (y * width + x) * 4);
  }
  return data;
}

function compose(source: Uint8Array, frame: Uint8Array) {
  return composePaidCarrierResult({ source, frame, mask, width, height, target: { source, mask, width, height },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, prompt: 'Remove the mark.' });
}

it('rejects a dark spill wider than the inward blend', () => {
  const source = raster(() => [245, 245, 245, 255]);
  const frame = raster((x, y) => x >= 86 && x < 126 && y >= 108 && y < 148 ? [0, 0, 0, 255] : [245, 245, 245, 255]);
  const locked = compositeWithInwardMaskLock(source, frame, mask, width, height, 2);
  expect(detectBoundarySpillDiscontinuity(source, frame, mask, width, height, locked.pixels, 2))
    .toMatchObject({ rejected: true });
  expect(() => compose(source, frame)).toThrow();
});

it('refuses a strong uncorrectable chroma cast on a textured surface', () => {
  const tone = (x: number, y: number) => 140 + Math.round(12 * Math.sin(x / 4) + 8 * Math.cos(y / 3));
  const source = raster((x, y) => [tone(x, y), tone(x, y), tone(x, y), 255]);
  const cast = raster((x, y) => [tone(x, y) + 18, tone(x, y), tone(x, y) - 18, 255]);
  expect(() => compose(source, cast)).toThrow();
  expect(compose(source, source.slice()).measurements.carrierRegistrationChecked).toBe(1);
});

it('refuses return-only letterbox bars on the active crop', () => {
  const tone = (x: number, y: number) => 140 + Math.round(15 * Math.sin(x / 4) + 24 * Math.cos(y / 3));
  const source = raster((x, y) => [tone(x, y), tone(x, y), tone(x, y), 255]);
  const letterboxed = raster((x, y) => y < 30 || y >= 226 ? [0, 0, 0, 255] : [tone(x, y), tone(x, y), tone(x, y), 255]);
  expect(() => compose(source, letterboxed)).toThrow(/letterboxing/);
});

it('does not translate the patch by one louver period to explain a one-sided shadow spill', () => {
  const tone = (y: number) => 135 + Math.round(32 * Math.sin(y * Math.PI / 5));
  const source = raster((_, y) => [tone(y), tone(y), tone(y), 255]);
  const frame = raster((x, y) => {
    const v = tone(y) - (x >= 90 && x < 166 && y >= 160 && y < 170 ? 38 : 0);
    return [v, v, v, 255];
  });
  const check = () => compose(source, frame);
  try {
    const { measurements } = check();
    expect(Math.abs(measurements.registrationShiftY ?? 0)).toBeLessThan(2);
    expect(measurements.carrierRegistrationChecked).toBe(1);
  } catch (error) {
    if (error instanceof Error && error.name !== 'AssertionError' && 'dispatch' in error) return;
    throw error;
  }
});

it('requires distant agreement before accepting one louver period as a translation', () => {
  const local = new Uint8Array(mask.length);
  for (let y = 45; y < 193; y++) local.fill(255, (y * width + 12) * 4, (y * width + 244) * 4);
  const tone = (y: number) => 135 + Math.round(32 * Math.sin(y * Math.PI / 5));
  const reference = raster((_, y) => [tone(y), tone(y), tone(y), 255]);
  const candidate = raster((x, y) => {
    const v = tone(y) - (x >= 12 && x < 244 && y >= 193 && y < 203 ? 38 : 0);
    return [v, v, v, 255];
  });
  const input = { candidate, candidateWidth: width, candidateHeight: height, reference, mask: local,
    targetWidth: width, targetHeight: height, mapping: null };
  const biased = registerGeminiCarrierFrame(input);
  expect(biased.anchorCount).toBeGreaterThan(64);
  expect(Math.abs(biased.shiftY)).toBeGreaterThanOrEqual(8);
  expect(registerGeminiCarrierFrame({ ...input, requireFarAgreement: true })).toMatchObject({
    shiftX: 0, shiftY: 0, scale: 1, reRegistered: false,
  });
});
