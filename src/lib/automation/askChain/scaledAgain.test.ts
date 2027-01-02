import { expect, it } from 'vitest';

import { scaled, scaledAgain, scaledPart } from './picture';
import type { Box, Pixels } from './types';

function plainScaledPart(from: Pixels, area: Box, edge: number, most = 1): Pixels {
  const width = area.right - area.left, height = area.bottom - area.top;
  const by = Math.min(most, edge / Math.max(width, height));
  const outWidth = Math.max(1, Math.round(width * by)), outHeight = Math.max(1, Math.round(height * by));
  const data = new Uint8ClampedArray(outWidth * outHeight * 4);
  const kx = width / outWidth, ky = height / outHeight;
  for (let y = 0; y < outHeight; y += 1) {
    const y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.min(height, Math.floor((y + 1) * ky)));
    for (let x = 0; x < outWidth; x += 1) {
      const x0 = Math.floor(x * kx), x1 = Math.max(x0 + 1, Math.min(width, Math.floor((x + 1) * kx)));
      let r = 0, g = 0, b = 0, a = 0;
      for (let v = y0; v < y1; v += 1) {
        for (let u = x0; u < x1; u += 1) {
          const at = ((v + area.top) * from.width + (u + area.left)) * 4;
          const k = from.data[at + 3]!;
          r += from.data[at]! * k;
          g += from.data[at + 1]! * k;
          b += from.data[at + 2]! * k;
          a += k;
        }
      }
      const outAt = (y * outWidth + x) * 4;
      if (a) { data[outAt] = r / a; data[outAt + 1] = g / a; data[outAt + 2] = b / a; }
      data[outAt + 3] = a / ((x1 - x0) * (y1 - y0));
    }
  }
  return { width: outWidth, height: outHeight, data };
}

function makePattern(width: number, height: number, alphas: readonly number[]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) {
    const x = p % width, y = Math.floor(p / width);
    data[p * 4] = (x * 73 + y * 41 + 17) % 256;
    data[p * 4 + 1] = (x * 29 + y * 97 + 53) % 256;
    data[p * 4 + 2] = (x * 59 + y * 13 + 101) % 256;
    data[p * 4 + 3] = alphas[(x * 7 + y * 11) % alphas.length]!;
  }
  return { width, height, data };
}

it('gives the same bytes as a picture scaled anew, wherever it changed', () => {
  const width = 611, height = 407, was: Pixels = { width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, n) => (n % 4 === 3 ? 255 : (n * 7919) % 256)) };
  for (const [left, top, right, bottom] of [[0, 0, 3, 5], [200, 101, 377, 290], [600, 400, 611, 407]] as const) {
    const now: Pixels = { ...was, data: was.data.slice() };
    for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) now.data[(y * width + x) * 4 + 1] = (x * y) % 251;
    expect(scaledAgain(now, was, scaled(was, 173), 173)).toEqual(scaled(now, 173));
  }
  expect(scaledAgain({ ...was, data: was.data.slice() }, was, scaled(was, 173), 173)).toEqual(scaled(was, 173));
});

it('matches naive area averaging bit-for-bit across odd sizes, sub-boxes and alpha distributions', () => {
  const sizes: readonly (readonly [number, number])[] = [[1, 1], [1, 17], [17, 1], [13, 9], [37, 53], [65, 49]];
  const alphaSets: readonly (readonly number[])[] = [[255], [0], [0, 1, 64, 128, 254, 255]];
  for (const [width, height] of sizes) {
    const full: Box = { left: 0, top: 0, right: width, bottom: height };
    const areas: Box[] = [
      full,
      { left: 0, top: 0, right: Math.max(1, Math.ceil(width / 2)), bottom: Math.max(1, Math.ceil(height / 2)) },
      { left: Math.floor(width / 3), top: Math.floor(height / 3), right: width, bottom: height },
    ];
    for (const alphas of alphaSets) {
      const source = makePattern(width, height, alphas);
      for (const edge of [1, 7, 19, Math.max(width, height), Math.max(width, height) * 2]) {
        expect(scaled(source, edge)).toEqual(plainScaledPart(source, full, edge, 1));
        expect(scaled(source, edge, 2)).toEqual(plainScaledPart(source, full, edge, 2));
        for (const area of areas) {
          expect(scaledPart(source, area, edge)).toEqual(plainScaledPart(source, area, edge, 1));
        }
      }
    }
  }
});

it('matches scaled on semi-transparent updates and unaligned buffers', () => {
  const was = makePattern(97, 63, [0, 1, 64, 128, 254, 255]);
  const seen = scaled(was, 31);
  const now: Pixels = { ...was, data: was.data.slice() };
  for (let y = 17; y < 39; y += 1) for (let x = 23; x < 71; x += 1) {
    const at = (y * was.width + x) * 4;
    now.data[at] = (x * 13) % 256;
    now.data[at + 3] = [0, 1, 128, 255][(x + y) % 4]!;
  }
  expect(scaledAgain(now, was, seen, 31)).toEqual(scaled(now, 31));
  const padded = new Uint8ClampedArray(now.data.length + 1);
  padded.set(now.data, 1);
  const unaligned: Pixels = { width: now.width, height: now.height, data: padded.subarray(1) };
  expect(scaledAgain(unaligned, was, seen, 31)).toEqual(scaled(unaligned, 31));
});
