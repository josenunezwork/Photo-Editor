import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  RAW_PAYLOAD_CHECKSUM_VERIFIED_BY_CONTENT_HASH,
  computeCompressedPayloadChecksum,
  computeRecoveryResourceHash,
  decodeRecoveryPixelResource,
  encodeRecoveryPixelResource,
  expandMask8ToRgba8,
} from './recoveryResourceCodec';

/** Sensor-like noise: 6 bits of entropy per byte, so deflate alone would save under 25% (the photographic case). */
function photoNoiseRgba(width: number, height: number): Uint8Array {
  return noisyRgba(width, height).map((v) => v & 0x3f);
}

function noisyRgba(width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  let state = 0x12345678;
  for (let i = 0; i < out.length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    out[i] = (state >>> 24) & 0xff;
  }
  return out;
}

function smoothRgba(width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4] = (i % width) >> 3;
    out[i * 4 + 1] = 40;
    out[i * 4 + 2] = 90;
    out[i * 4 + 3] = 255;
  }
  return out;
}

describe('recovery codec compressibility probe', () => {
  it('stores incompressible photographic rasters raw, with the content hash as the only integrity check', () => {
    const width = 512;
    const height = 512; // 1 MiB, above the probe threshold
    const pixels = photoNoiseRgba(width, height);
    // Without the probe this raster deflates (smaller than raw), so 'raw' below proves the probe ran.
    expect(deflateSync(pixels, { level: 1 }).byteLength).toBeLessThan(pixels.byteLength);
    const encoded = encodeRecoveryPixelResource({ kind: 'rgba8', width, height, pixels });
    expect(encoded.compression).toBe('raw');
    expect(encoded.byteLength).toBe(pixels.byteLength);
    expect(encoded.compressedChecksum).toBe(RAW_PAYLOAD_CHECKSUM_VERIFIED_BY_CONTENT_HASH);
    expect(encoded.contentHash).toBe(computeRecoveryResourceHash('rgba8', width, height, pixels));

    const decoded = decodeRecoveryPixelResource({ ...encoded, compressed: encoded.compressed! });
    expect(decoded!.data).toEqual(pixels);
  });

  it('still deflates smooth and sparse rasters and masks', () => {
    const smooth = encodeRecoveryPixelResource({ kind: 'rgba8', width: 512, height: 512, pixels: smoothRgba(512, 512) });
    expect(smooth.compression).toBe('deflate');
    expect(smooth.byteLength).toBeLessThan(512 * 512);
    const mask = encodeRecoveryPixelResource({ kind: 'mask8', width: 1024, height: 1024, pixels: new Uint8Array(1024 * 1024) });
    expect(mask.compression).toBe('deflate');
    expect(mask.compressedChecksum).toBe(computeCompressedPayloadChecksum(mask.compressed!));
  });

  it('keeps the byte-wise checksum on small raw rows so they stay byte-identical to the old writer', () => {
    const pixels = noisyRgba(16, 16);
    const encoded = encodeRecoveryPixelResource({ kind: 'rgba8', width: 16, height: 16, pixels });
    expect(encoded.compression).toBe('raw');
    expect(encoded.compressedChecksum).toBe(computeCompressedPayloadChecksum(pixels));
  });

  it('reads rows in the old shapes: real byte-wise checksums on large deflate and large raw payloads', () => {
    const width = 512;
    const height = 512;
    const smooth = smoothRgba(width, height);
    const deflated = deflateSync(smooth, { level: 1 });
    const hash = computeRecoveryResourceHash('rgba8', width, height, smooth);
    const oldDeflate = {
      contentHash: hash, format: 'rgba8' as const, width, height, rawByteLength: smooth.byteLength,
      compression: 'deflate' as const, compressedChecksum: computeCompressedPayloadChecksum(deflated), compressed: deflated,
    };
    expect(decodeRecoveryPixelResource(oldDeflate)!.data).toEqual(smooth);

    const noisy = noisyRgba(width, height);
    const oldRaw = {
      contentHash: computeRecoveryResourceHash('rgba8', width, height, noisy), format: 'rgba8' as const, width, height,
      rawByteLength: noisy.byteLength, compression: 'raw' as const,
      compressedChecksum: computeCompressedPayloadChecksum(noisy), compressed: noisy.slice(),
    };
    expect(decodeRecoveryPixelResource(oldRaw)!.data).toEqual(noisy);
    // A flipped byte is still refused: the content hash covers every raw byte.
    const flipped = noisy.slice();
    flipped[777]! ^= 1;
    expect(decodeRecoveryPixelResource({ ...oldRaw, compressed: flipped })).toBeNull();
    expect(decodeRecoveryPixelResource({ ...oldRaw, compressed: noisy.slice(), compressedChecksum: RAW_PAYLOAD_CHECKSUM_VERIFIED_BY_CONTENT_HASH })!.data).toEqual(noisy);
  });

  it('returns an exact-size owned buffer from a deflate decode and refuses an overlong stream', () => {
    const width = 256;
    const height = 256;
    const smooth = smoothRgba(width, height);
    const encoded = encodeRecoveryPixelResource({ kind: 'rgba8', width, height, pixels: smooth });
    expect(encoded.compression).toBe('deflate');
    const decoded = decodeRecoveryPixelResource({ ...encoded, compressed: encoded.compressed! })!;
    expect(decoded.data.byteLength).toBe(smooth.byteLength);
    expect(decoded.data.byteOffset).toBe(0);
    expect(decoded.data.buffer.byteLength).toBe(smooth.byteLength);

    const longer = new Uint8Array(smooth.byteLength + 16).fill(3);
    longer.set(smooth);
    const overlong = deflateSync(longer, { level: 1 });
    expect(decodeRecoveryPixelResource({ ...encoded, compressed: overlong })).toBeNull();
  });

  it('expands a mask to RGBA identically to the byte loop', () => {
    const mask = new Uint8Array(1000).map((_, i) => (i * 37) & 0xff);
    const expected = new Uint8Array(mask.length * 4);
    mask.forEach((v, i) => { expected.set([v, v, v, 255], i * 4); });
    expect(expandMask8ToRgba8(mask)).toEqual(expected);
  });
});
