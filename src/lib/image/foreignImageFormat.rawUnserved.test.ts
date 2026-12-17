import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeSyntheticDng } from './rawDng.testFixture';

// Review round 1 (F2): while the RAW decoder is not served, a DNG that reaches the open path keeps the route it had
// before RAW support (the file unchanged, for the TIFF route), and no refusal shows an HTTP status or a hash.
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

const dng = () => writeSyntheticDng({ patches: [[200, 100, 50]], columns: 1, patchSize: 4 }).bytes as Uint8Array<ArrayBuffer>;

describe('browser DNG open while the decoder is not served', () => {
  for (const [label, response] of [['404', () => new Response(null, { status: 404 })], ['SPA fallback page', () => new Response('<!doctype html>', { status: 200 })]] as const) {
    it(`a TIFF-named DNG is handed on unchanged (${label})`, async () => {
      vi.stubGlobal('location', new URL('http://127.0.0.1/'));
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response());
      const { toBrowserDecodableImageFile } = await import('./foreignImageFormat');
      const file = new File([dng()], 'scan.tif', { type: 'image/tiff' });
      await expect(toBrowserDecodableImageFile(file)).resolves.toBe(file);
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
