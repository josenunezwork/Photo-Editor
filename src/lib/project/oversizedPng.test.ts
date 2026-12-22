import { describe, expect, it } from 'vitest';

import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { crc32 } from '@/lib/platform/archiveLimits';

import { decodeReducedPng, probePng, reducedSize } from './oversizedPng';

function noise(width: number, height: number, seed = 7) {
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < data.length; index += 1) {
    seed = (seed * 48_271) % 2_147_483_647;
    data[index] = seed & 0xff;
  }
  return { width, height, data };
}

/** A smooth ramp, so the writer picks predicting row filters rather than none. */
function ramp(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    data.set([(x * 3) & 255, (y * 5) & 255, (x + y) & 255, 255 - (x & 31)], (y * width + x) * 4);
  }
  return { width, height, data };
}

async function* inPieces(bytes: Uint8Array, size: number) {
  await Promise.resolve();
  for (let at = 0; at < bytes.byteLength; at += size) yield bytes.subarray(at, at + size);
}

const decode = (png: Uint8Array, size: { width: number; height: number }, factor: number, kind: 'color' | 'coverage' = 'color', piece = 1000) =>
  decodeReducedPng(inPieces(png, piece), size, factor, kind);

describe('decodeReducedPng', () => {
  it.each([1, 7, 4096])('returns the stored bytes at factor 1, fed %i bytes at a time', async (piece) => {
    for (const picture of [ramp(33, 20), noise(17, 9)]) {
      const result = await decode(encodeRgba8Png(picture), picture, 1, 'coverage', piece);
      expect(result).toEqual(picture);
    }
  });

  it('averages color in linear light weighted by alpha, with short squares at the edges', async () => {
    const picture = noise(11, 7);
    const factor = 3;
    const result = await decode(encodeRgba8Png(picture), picture, factor);
    expect([result.width, result.height]).toEqual([4, 3]);
    for (let y = 0; y < 3; y += 1) for (let x = 0; x < 4; x += 1) {
      const sums = [0, 0, 0, 0];
      let count = 0;
      for (let sy = y * factor; sy < Math.min(7, (y + 1) * factor); sy += 1) for (let sx = x * factor; sx < Math.min(11, (x + 1) * factor); sx += 1) {
        const at = (sy * 11 + sx) * 4;
        const alpha = picture.data[at + 3]!;
        for (let c = 0; c < 3; c += 1) sums[c]! += srgbToLinearChannel(picture.data[at + c]! / 255) * alpha;
        sums[3]! += alpha;
        count += 1;
      }
      const at = (y * 4 + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        expect(Math.abs(result.data[at + c]! - linearToSrgbChannel(sums[c]! / sums[3]!) * 255)).toBeLessThanOrEqual(0.51);
      }
      expect(result.data[at + 3]).toBe(Math.round(sums[3]! / count));
    }
  });

  it('lets no hidden color out of transparent pixels', async () => {
    const data = new Uint8Array([10, 200, 30, 255, 255, 0, 255, 0]);
    const result = await decode(encodeRgba8Png({ width: 2, height: 1, data }), { width: 2, height: 1 }, 2);
    expect([...result.data]).toEqual([10, 200, 30, 128]);
  });

  it('refuses damaged pictures and pictures of another size', async () => {
    const picture = noise(16, 16);
    const png = encodeRgba8Png(picture);
    const flipped = png.slice();
    flipped[60]! ^= 1;
    const badAdler = png.slice();
    const idatEnd = png.byteLength - 12 - 4;
    badAdler[idatEnd - 1]! ^= 1;
    const idatStart = png.findIndex((_, at) => String.fromCharCode(...png.subarray(at, at + 4)) === 'IDAT');
    new DataView(badAdler.buffer).setUint32(idatEnd, crc32(badAdler.subarray(idatStart, idatEnd)));
    for (const bytes of [flipped, badAdler, png.slice(0, -12), png.slice(0, 200), new Uint8Array([...png, 0])]) {
      await expect(decode(bytes, picture, 2)).rejects.toThrow('damaged');
    }
    await expect(decode(png, { width: 16, height: 15 }, 2)).rejects.toThrow('damaged');
    await expect(decode(png, { width: 8, height: 32 }, 2)).rejects.toThrow('damaged');
  });
});

describe('probePng', () => {
  it('reads the size, and says only the app’s own plain format can shrink', () => {
    const png = encodeRgba8Png(noise(5, 3));
    expect(probePng(png)).toEqual({ width: 5, height: 3, reducible: true });
    const palette = png.slice();
    palette[25] = 3;
    expect(probePng(palette).reducible).toBe(false);
    const profile = new Uint8Array([...png.subarray(0, 33), 0, 0, 0, 0, ...[...'iCCP'].map((c) => c.charCodeAt(0)), 0, 0, 0, 0, ...png.subarray(33)]);
    expect(probePng(profile).reducible).toBe(false);
    expect(() => probePng(png.subarray(0, 20))).toThrow('damaged');
    expect(() => probePng(new Uint8Array(64))).toThrow('damaged');
  });
});

it('reducedSize rounds up', () => {
  expect(reducedSize({ w: 9, h: 1 }, 8)).toEqual({ w: 2, h: 1 });
});
