import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeSyntheticDng } from './rawDng.testFixture';

// Review round 1 (F1/F4): the production build's BASE_URL is './', and inside the decode worker `location` is the worker
// script under worker-lazy/. The decoder must still come from ADR 0011's <origin>/raw-wasm/ root.
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

describe('RAW decoder URL with the production base', () => {
  for (const at of ['https://editor.example/worker-lazy/codec-worker-decode-BLQw8_cW.js', 'https://editor.example/', 'https://editor.example/index.html']) {
    it(`fetches <origin>/raw-wasm/raw_decoder.wasm from ${at}`, async () => {
      vi.stubEnv('BASE_URL', './');
      vi.stubGlobal('location', new URL(at));
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));
      const { decodeRawImage } = await import('./rawImageDecode');
      const bytes = writeSyntheticDng({ patches: [[1, 2, 3]], columns: 1, patchSize: 8 }).bytes;
      await decodeRawImage(bytes, { maxPixels: 1_000_000 }).catch(() => undefined);
      expect(String(fetch.mock.calls[0]![0])).toBe('https://editor.example/raw-wasm/raw_decoder.wasm');
    });
  }
});
