import { expect, it } from 'vitest';
import { completePaidMarkFootprint } from './paidMarkFootprint';

it('recovers pinholes and the collar with exact protection on a touching neighbour', () => {
  const width = 48;
  const height = 48;
  const fittedMark = new Uint8Array(width * height);
  const permission = new Uint8Array(fittedMark.length);
  const protectedPixels = new Uint8Array(fittedMark.length);
  for (let y = 4; y < 44; y++) {
    permission.fill(255, y * width + 4, y * width + 33);
    if (y >= 12 && y < 28) fittedMark.fill(255, y * width + 12, y * width + 30);
  }
  fittedMark[15 * width + 15] = 0;
  fittedMark[16 * width + 16] = 0;
  protectedPixels[16 * width + 16] = 255;
  protectedPixels[17 * width + 30] = 255;
  fittedMark[29 * width + 30] = 111;
  const source = new Uint8Array(fittedMark.length * 4);
  for (let i = 0; i < fittedMark.length; i++) {
    const pigment = fittedMark[i] || i === 15 * width + 15 || i === 16 * width + 16;
    source.set(pigment ? [190, 20, 20, 255] : [140, 140, 140, 255], i * 4);
  }
  source.set([165, 80, 80, 255], (30 * width + 30) * 4);
  const { alpha, filledHolePixels, collarPixels, clippedMarkPixels } = completePaidMarkFootprint({
    width, height, fittedMark, source, permission, protectedPixels,
  });
  expect(filledHolePixels).toBe(1);
  expect(collarPixels).toBeGreaterThan(0);
  expect(clippedMarkPixels).toBe(0);
  expect(alpha[15 * width + 15]).toBe(255);
  expect(alpha[30 * width + 30]).toBe(255);
  expect(alpha[16 * width + 16]).toBe(0);
  expect(alpha[17 * width + 30]).toBe(0);
  expect(alpha[29 * width + 33]).toBe(0);
  expect(alpha.every((value, i) => !value || (value <= permission[i]! && !protectedPixels[i]))).toBe(true);
});

it('keeps a clean letter counter and same-ink product trim outside the grounded mark', () => {
  const width = 48, height = 48;
  const fittedMark = new Uint8Array(width * height);
  const source = new Uint8Array(fittedMark.length * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const counter = x >= 17 && x < 27 && y >= 17 && y < 27;
    const mark = x >= 14 && x < 30 && y >= 14 && y < 30 && !counter;
    if (mark) fittedMark[i] = 255;
    source.set(mark || x === 32 ? [220, 30, 30, 255] : [140, 140, 140, 255], i * 4);
  }
  const permission = new Uint8Array(fittedMark.length).fill(255);
  const input = { width, height, source, fittedMark, permission };
  const { alpha } = completePaidMarkFootprint(input);
  for (let y = 17; y < 27; y++) for (let x = 17; x < 27; x++) expect(alpha[y * width + x]).toBe(0);
  for (let y = 14; y < 30; y++) expect(alpha[y * width + 32]).toBe(0);
});


it('separates reliable detail clipping with hard exclusions taking precedence', () => {
  const width = 20, height = 20;
  const fittedMark = new Uint8Array(width * height).fill(255);
  const source = new Uint8Array(width * height * 4).fill(255);
  const permission = new Uint8Array(width * height).fill(255);
  const protectedClipAllowed = new Uint8Array(width * height);
  protectedClipAllowed.fill(255, 0, 15);
  permission.fill(0, 10, 15);
  const result = completePaidMarkFootprint({ width, height, fittedMark, source, permission, protectedClipAllowed });
  expect(result.protectedClippedPixels).toBe(10);
  expect(result.clippedMarkPixels).toBe(5);
  expect(result.alpha.slice(0, 15)).toEqual(new Uint8Array(15));
});
