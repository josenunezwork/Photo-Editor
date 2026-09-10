import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { buildPng, pngChunk } from '@/test/pngFixtures';
import { declaresNoColorTransform } from './srgbSource';

const plainPng = encodeRgba8Png({ width: 2, height: 1, data: Uint8Array.from([200, 100, 37, 0, 17, 233, 91, 1]) });

function taggedPng(type: string, payload: number[] = [0]): Uint8Array {
  return Uint8Array.from([...plainPng.subarray(0, 33), ...pngChunk(type, Uint8Array.from(payload)), ...plainPng.subarray(33)]);
}

function webp(chunks: [string, number[]][]): Uint8Array {
  const body: number[] = [...'WEBP'].map((character) => character.charCodeAt(0));

  for (const [type, payload] of chunks) {
    body.push(...[...type].map((character) => character.charCodeAt(0)));
    body.push(payload.length & 255, payload.length >> 8 & 255, payload.length >> 16 & 255, payload.length >>> 24);
    body.push(...payload);
    if (payload.length % 2 === 1) body.push(0);
  }

  return Uint8Array.from([
    ...[...'RIFF'].map((character) => character.charCodeAt(0)),
    body.length & 255, body.length >> 8 & 255, body.length >> 16 & 255, body.length >>> 24,
    ...body,
  ]);
}

describe('sRGB interpretation of an import source', () => {
  it('accepts a PNG that declares no colour transform, including one that declares sRGB itself', () => {
    expect(declaresNoColorTransform(plainPng)).toBe(true);
    expect(declaresNoColorTransform(taggedPng('sRGB'))).toBe(true);
    expect(declaresNoColorTransform(buildPng({
      width: 3, height: 2, bitDepth: 4, colorType: 3, interlace: 1, palette: [1, 2, 3], sample: () => 0,
    }))).toBe(true);
  });

  it.each(['iCCP', 'gAMA', 'cHRM', 'cICP', 'acTL'])('keeps the normalized path for a PNG declaring %s', (type) => {
    expect(declaresNoColorTransform(taggedPng(type))).toBe(false);
  });

  it('accepts lossy and lossless WebP that carry no ICC profile', () => {
    expect(declaresNoColorTransform(webp([['VP8L', [1, 2, 3]]]))).toBe(true);
    expect(declaresNoColorTransform(webp([['VP8X', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]], ['ALPH', [7]], ['VP8 ', [4, 5]]]))).toBe(true);
    expect(declaresNoColorTransform(webp([['VP8L', [1]], ['EXIF', [9, 9]]]))).toBe(true);
  });

  it('keeps the normalized path for a profiled, animated, or unrecognised WebP', () => {
    expect(declaresNoColorTransform(webp([['VP8X', [0]], ['ICCP', [1, 2, 3]], ['VP8L', [1]]]))).toBe(false);
    expect(declaresNoColorTransform(webp([['VP8X', [0]], ['ANIM', [1, 2]], ['ANMF', [3]]]))).toBe(false);
    expect(declaresNoColorTransform(webp([['VP8X', [0]]]))).toBe(false);
  });

  it('refuses anything it cannot positively recognise as transform-free', () => {
    expect(declaresNoColorTransform(new Uint8Array())).toBe(false);
    expect(declaresNoColorTransform(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]))).toBe(false);
    expect(declaresNoColorTransform(Uint8Array.from('GIF89a', (character) => character.charCodeAt(0)))).toBe(false);
    // A truncated file must not read as a clean one: the PNG arm requires IEND
    // and the WebP arm requires a real image chunk.
    expect(declaresNoColorTransform(plainPng.subarray(0, plainPng.length - 12))).toBe(false);
    expect(declaresNoColorTransform(webp([['VP8L', [1, 2, 3]]]).subarray(0, 14))).toBe(false);
  });
});
