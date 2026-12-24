import { inflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { embedPngIccProfile } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { iccProfileForNclx } from './nclxColorProfile';
import { extractColorProfileFromBytes } from './colorProfile';
import { decodePngPixels } from './pngDecoder';
import { storedPngParts } from './storedPng';

const profile = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
const joined = async (parts: Uint8Array[]) => new Uint8Array(await new Blob(parts as Uint8Array<ArrayBuffer>[]).arrayBuffer());

describe('uncompressed PNG for the browser’s colour conversion', () => {
  // 16,384 px is the widest texture; its row needs a second stored block (65,535 bytes at most in each).
  it.each([[1, 1], [3, 5], [1500, 7], [16_383, 2], [16_384, 3]])('carries %i×%i pixels and the profile exactly as the compressed one does', async (width, height) => {
    const data = new Uint8Array(width * height * 4);
    for (let at = 0, seed = 7; at < data.length; at += 1) { seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) | 0; data[at] = at % 3 ? seed >>> 24 : 255; }
    const png = await joined(await storedPngParts({ width, height, data }, profile));
    // The decoder checks every CRC but not the zlib checksum, which `inflateSync` does.
    const decoded = await decodePngPixels(png);
    const idat = Buffer.from(png).indexOf('IDAT') + 4;
    expect(inflateSync(png.subarray(idat, png.length - 16)).length).toBe(height * (width * 4 + 1));
    expect([decoded.width, decoded.height]).toEqual([width, height]);
    expect(Buffer.compare(decoded.data, data)).toBe(0);
    const compressed = await embedPngIccProfile(encodeRgba8Png({ width, height, data }, { level: 1 }), profile, 'Source ICC');
    expect(extractColorProfileFromBytes(png)).toEqual(extractColorProfileFromBytes(compressed));
  });
});
