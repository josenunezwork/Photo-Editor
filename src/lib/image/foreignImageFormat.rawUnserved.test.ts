import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeSyntheticDng } from './rawDng.testFixture';

// When the RAW decoder cannot be fetched, a DNG is refused as such: handed on, the TIFF decoder would open its small
// preview as if it were the photo. No refusal shows an HTTP status or a hash.
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

const dng = () => writeSyntheticDng({ patches: [[200, 100, 50]], columns: 1, patchSize: 4 }).bytes as Uint8Array<ArrayBuffer>;

describe('browser DNG open while the decoder cannot be fetched', () => {
  for (const [label, response] of [['404', () => new Response(null, { status: 404 })], ['SPA fallback page', () => new Response('<!doctype html>', { status: 200 })]] as const) {
    it(`a TIFF-named DNG is refused, not opened as its preview (${label})`, async () => {
      vi.stubGlobal('location', new URL('http://127.0.0.1/'));
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response());
      const { toBrowserDecodableImageFile } = await import('./foreignImageFormat');
      const file = new File([dng()], 'scan.tif', { type: 'image/tiff' });
      await expect(toBrowserDecodableImageFile(file)).rejects.toMatchObject({ name: 'RawDecoderUnavailableError', code: 'unavailable' });
    });

    it(`the decoder's refusal is plain words (${label})`, async () => {
      vi.stubGlobal('location', new URL('http://127.0.0.1/'));
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response());
      const { decodeRawImage } = await import('./rawImageDecode');
      const error = await decodeRawImage(dng(), { maxPixels: 1_000_000 }).then(() => null, (caught: unknown) => caught as Error);
      expect(error?.message).toMatch(/camera RAW/u);
      expect(error?.message).not.toMatch(/HTTP|sha256|[0-9a-f]{64}/u);
    });
  }
});
