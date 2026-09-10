import { describe, expect, it } from 'vitest';

import { buildPng, patchPngHeader } from '@/test/pngFixtures';
import { decodeInterchangePngToPixels, decodePngToPixels } from './syncArchive';

/**
 * Third-party OpenRaster layers arrive in whatever PNG encoding the authoring
 * tool emitted. This suite runs the production interchange decoder in Node,
 * where `createImageBitmap` does not exist — so any file that still falls back
 * to the browser/Canvas2D path fails loudly here instead of silently losing
 * hidden RGB. That is the point: the fallback is visible, not silent.
 */

const alphas = [0, 1, 2, 3, 5, 8, 13, 16, 32, 64, 100, 128, 200, 254, 255];
const colors = [[200, 100, 37], [255, 128, 1], [17, 233, 91]];
const sweep = colors.flatMap((color) => alphas.flatMap((alpha) => [...color, alpha]));
const sample = (x: number, y: number, channel: number): number => (channel === 3 ? alphas[x]! : colors[y]![channel]!);

describe('OpenRaster interchange PNG decoding', () => {
  it.each([
    ['interlaced RGBA', buildPng({ width: 15, height: 3, bitDepth: 8, colorType: 6, interlace: 1, sample })],
    ['non-interlaced RGBA', buildPng({ width: 15, height: 3, bitDepth: 8, colorType: 6, sample })],
    ['paletted with tRNS', buildPng({
      width: 15, height: 3, bitDepth: 8, colorType: 3,
      palette: colors.flatMap((color) => alphas.map(() => color).flat()),
      transparency: colors.flatMap(() => alphas),
      sample: (x, y) => y * 15 + x,
    })],
  ])('decodes %s without any browser surface, keeping RGB beneath zero alpha', async (_name, bytes) => {
    const pixels = await decodeInterchangePngToPixels(bytes);

    expect(pixels.width).toBe(15);
    expect(pixels.height).toBe(3);
    expect(Array.from(pixels.data)).toEqual(sweep);
  });

  it('falls back visibly, never silently, for a 16-bit PNG this decoder will not approximate', async () => {
    const deep = patchPngHeader(buildPng({ width: 15, height: 3, bitDepth: 8, colorType: 6, sample }), 8, 16);

    await expect(decodeInterchangePngToPixels(deep)).rejects.toThrow('Image decoding is unavailable in this environment.');
  });

  it('keeps the native asset decoder refusing anything but the writer format', async () => {
    const interlaced = buildPng({ width: 15, height: 3, bitDepth: 8, colorType: 6, interlace: 1, sample });

    await expect(decodePngToPixels(interlaced)).rejects.toThrow('Expected a non-interlaced RGBA8 PNG image.');
  });
});
