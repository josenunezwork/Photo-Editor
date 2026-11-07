import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { digestGeneralImageDiagnosticCandidateRaster } from './diagnosticCandidateProtocol';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_DIGEST_DOMAIN } from './diagnosticCandidateTypes';
import { digestGeneralImageDiagnosticRaster } from './diagnosticRasterProtocol';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_DIGEST_DOMAIN } from './diagnosticRasterTypes';
import { encodeGeneralImagePixels } from './pixels';

function legacyDigest(width: number, height: number, rgba: Uint8Array, domain: string): string {
  return createHash('sha256').update(domain).update(Buffer.from([0]))
    .update(width.toString()).update(Buffer.from([0x78])).update(height.toString())
    .update(Buffer.from([0x0a])).update(rgba).digest('hex');
}

function opaquePixels(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    bytes.set([i % 256, (i * 3) % 256, (i * 7) % 256, 255], i * 4);
  }
  return bytes;
}

describe('diagnostic raster digest compatibility', () => {
  it('matches independently calculated fixed vectors and keeps domains distinct', async () => {
    const pixels = encodeGeneralImagePixels(1, 1, Uint8Array.of(1, 2, 3, 255))!;
    expect(await digestGeneralImageDiagnosticRaster(pixels)).toBe('52fbaf28d1c74bb116df0045570acfad51f319fc501ed0427f2b0c8de44494ae');
    expect(await digestGeneralImageDiagnosticCandidateRaster(pixels)).toBe('7857236dac575f09a50f2b4bc229d60c58792db1d4097bdb2eddb48a05510edc');
  });

  it.each([[1, 1], [12, 9], [3, 17], [512, 512]])('preserves both legacy encodings for %i by %i', async (width, height) => {
    const rgba = opaquePixels(width, height);
    const original = rgba.slice();
    const pixels = encodeGeneralImagePixels(width, height, rgba)!;
    const snapshot = { ...pixels };
    expect(await digestGeneralImageDiagnosticRaster(pixels)).toBe(legacyDigest(width, height, rgba, GENERAL_IMAGE_DIAGNOSTIC_RASTER_DIGEST_DOMAIN));
    expect(await digestGeneralImageDiagnosticCandidateRaster(pixels)).toBe(legacyDigest(width, height, rgba, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_DIGEST_DOMAIN));
    expect(rgba).toEqual(original);
    expect(pixels).toEqual(snapshot);
  });

  it.each([digestGeneralImageDiagnosticRaster, digestGeneralImageDiagnosticCandidateRaster])('rejects invalid dimensions, bytes, and transparent pixels', async digest => {
    await expect(digest({ width: 0, height: 1, rgbaBase64: '' })).rejects.toThrow('Invalid diagnostic raster dimensions.');
    await expect(digest({ width: 513, height: 1, rgbaBase64: '' })).rejects.toThrow('Invalid diagnostic raster dimensions.');
    await expect(digest({ width: 1, height: 1, rgbaBase64: 'invalid' })).rejects.toThrow('Invalid diagnostic raster pixels.');
    const transparent = encodeGeneralImagePixels(1, 1, Uint8Array.of(1, 2, 3, 0))!;
    await expect(digest(transparent)).rejects.toThrow('Diagnostic rasters must be opaque.');
  });
});
