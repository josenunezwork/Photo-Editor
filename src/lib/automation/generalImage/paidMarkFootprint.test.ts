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
  const { alpha, filledHolePixels, collarPixels, clippedMarkPixels } = completePaidMarkFootprint({
    width, height, fittedMark, permission, protectedPixels,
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
