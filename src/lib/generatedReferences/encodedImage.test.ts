import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_GENERATED_REFERENCE_OBJECT_BYTES,
  sha256Blob,
  validateEncodedImage,
  type EncodedImageCanonicalizer,
} from './encodedImage';
import {
  animatedPngPolicyFixture,
  animatedWebpPolicyFixture,
  extendedWebpFixture,
  jpegFixture,
  jpegWithMetadataFixture,
  losslessWebpFixture,
  lossyWebpFixture,
  pngFixture,
  pngPolicyFixture,
  pngWithMetadataFixture,
  retagBlob,
  webpWithMetadataFixture,
} from './testFixtures';

afterEach(() => {
  vi.unstubAllGlobals();
});

const canonicalizer: EncodedImageCanonicalizer = async () => pngFixture();

describe('generated-reference encoded image validation', () => {
  it('accepts supported provider encodings and returns only canonical pixel PNG', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    for (const [fixture, mime] of [
      [pngFixture(), 'image/png'],
      [jpegFixture(), 'image/jpeg'],
      [lossyWebpFixture(), 'image/webp'],
      [losslessWebpFixture(), 'image/webp'],
      [extendedWebpFixture(), 'image/webp'],
    ] as const) {
      await expect(validateEncodedImage(fixture, mime, { canonicalizer })).resolves.toMatchObject({
        mime: 'image/png',
        sourceMime: mime,
        width: 2,
        height: 2,
        blob: expect.objectContaining({ type: 'image/png' }),
      });
    }
  });

  it('rejects MIME disagreement, unknown magic, truncation, zero dimensions, and oversize input', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    const jpegAsPng = await retagBlob(jpegFixture(), 'image/png');
    await expect(validateEncodedImage(jpegAsPng, 'image/png')).rejects.toThrow('magic');
    await expect(validateEncodedImage(
      new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
      'image/png',
    )).rejects.toThrow('magic');
    const validPng = pngFixture();
    await expect(validateEncodedImage(
      validPng.slice(0, validPng.size - 3, 'image/png'),
      'image/png',
    )).rejects.toThrow(/truncated|missing/);
    const validJpeg = jpegFixture();
    await expect(validateEncodedImage(
      validJpeg.slice(0, validJpeg.size - 2, 'image/jpeg'),
      'image/jpeg',
    )).rejects.toThrow(/truncated|missing/);
    const validWebp = lossyWebpFixture();
    await expect(validateEncodedImage(
      validWebp.slice(0, validWebp.size - 1, 'image/webp'),
      'image/webp',
    )).rejects.toThrow(/length|truncated/);
    await expect(validateEncodedImage(pngPolicyFixture(0, 2), 'image/png'))
      .rejects.toThrow('dimensions');
    await expect(validateEncodedImage(pngPolicyFixture(16_385, 1), 'image/png'))
      .rejects.toThrow('dimensions');
    await expect(validateEncodedImage(pngPolicyFixture(10_000, 7_000), 'image/png'))
      .rejects.toThrow('dimensions');
    await expect(validateEncodedImage(
      new Blob([new Uint8Array(MAX_GENERATED_REFERENCE_OBJECT_BYTES + 1)], { type: 'image/png' }),
      'image/png',
    )).rejects.toThrow('byte length');
  });

  it('rejects APNG and animated WebP before pixel canonicalization', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    await expect(validateEncodedImage(
      animatedPngPolicyFixture(),
      'image/png',
    )).rejects.toThrow('Animated PNG');
    await expect(validateEncodedImage(
      animatedWebpPolicyFixture(),
      'image/webp',
    )).rejects.toThrow('Animated WebP');
  });

  it('rejects prompt-bearing PNG, JPEG, and WebP metadata before canonicalization', async () => {
    const pngMetadata = ['tEXt', 'iTXt', 'zTXt', 'eXIf'] as const;
    for (const type of pngMetadata) {
      const fixture = pngWithMetadataFixture(type);
      expect(new TextDecoder().decode(await fixture.arrayBuffer())).toContain('private sentinel');
      await expect(validateEncodedImage(fixture, 'image/png', { canonicalizer }))
        .rejects.toThrow('metadata');
    }
    const jpegMetadata = [0xe1, 0xe2, 0xe3, 0xed, 0xfe] as const;
    for (const marker of jpegMetadata) {
      const fixture = jpegWithMetadataFixture(marker);
      expect(new TextDecoder().decode(await fixture.arrayBuffer())).toContain('private sentinel');
      await expect(validateEncodedImage(fixture, 'image/jpeg', { canonicalizer }))
        .rejects.toThrow(/metadata|comment/);
    }
    const webpMetadata = ['EXIF', 'XMP ', 'ICCP', 'PRIV'] as const;
    for (const type of webpMetadata) {
      const fixture = webpWithMetadataFixture(type);
      expect(new TextDecoder().decode(await fixture.arrayBuffer())).toContain('private sentinel');
      await expect(validateEncodedImage(fixture, 'image/webp', { canonicalizer }))
        .rejects.toThrow(/metadata|allowlist/);
    }
  });

  it('fails closed without browser pixel decode and has no structural-only bypass', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    await expect(validateEncodedImage(pngFixture(), 'image/png'))
      .rejects.toThrow(/decoder|canonicalization/);
  });

  it('rejects canonical output with dimensions that disagree with the provider image', async () => {
    await expect(validateEncodedImage(pngFixture(), 'image/png', {
      canonicalizer: async () => pngPolicyFixture(99, 2),
    })).rejects.toThrow('dimensions do not match');
  });

  it('rejects a canonicalizer that does not return an exact PNG Blob', async () => {
    await expect(validateEncodedImage(pngFixture(), 'image/png', {
      canonicalizer: async () => new Blob(['not png'], { type: 'image/png' }),
    })).rejects.toThrow(/not an exact PNG|signature/);
    await expect(validateEncodedImage(pngFixture(), 'image/png', {
      canonicalizer: async () => jpegFixture(),
    })).rejects.toThrow('object policy');
  });

  it('fails closed when Web Crypto SHA-256 is unavailable', async () => {
    await expect(sha256Blob(pngFixture(), { subtle: null })).rejects.toThrow('unavailable');
    await expect(sha256Blob(pngFixture())).resolves.toMatch(/^[0-9a-f]{64}$/);
  });

  it('matches the published SHA-256 vector for abc', async () => {
    await expect(sha256Blob(new Blob(['abc']))).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
