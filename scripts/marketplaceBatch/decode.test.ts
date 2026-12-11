import { afterEach, describe, expect, it, vi } from 'vitest';
import { startBrowserColorDecoder } from './decode';

const browser = vi.hoisted(() => ({ origin: '', close: vi.fn(), route: vi.fn() }));
vi.mock('@playwright/test', () => ({ chromium: { launch: vi.fn(async () => ({
  close: browser.close,
  newContext: async () => ({
    route: browser.route,
    newPage: async () => ({
      goto: async (url: string) => { browser.origin = new URL(url).origin; },
      evaluate: async (run: (value: unknown) => unknown, value: unknown) => run(value),
    }),
  }),
})) } }));

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('offline browser colour pixel transfer', () => {
  it('transfers exact pixels in bounded requests so a large photo never enters one protocol message', async () => {
    const width = 768, height = 1024;
    const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 251);
    const originalFetch = globalThis.fetch;
    const sizes: number[] = [];
    let bufferBodies = 0;
    vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
      // Each chunk goes as a Blob: Chromium uploads an ArrayBuffer body to the loopback origin about 7x slower.
      if (options?.body instanceof Blob) sizes.push(options.body.size);
      if (ArrayBuffer.isView(options?.body)) bufferBodies += 1;
      return originalFetch(new URL(url, browser.origin), options);
    });
    vi.stubGlobal('createImageBitmap', async () => ({ width, height, close: vi.fn() }));
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return { drawImage: vi.fn(), getImageData: () => ({ data: pixels }) }; }
    });
    const decoder = await startBrowserColorDecoder();
    try {
      const result = await decoder.decodeToSrgb(new Uint8Array([0xff, 0xd8, 0xff]), 'jpeg');
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.source.rgba).toEqual(pixels);
      expect(sizes.length).toBeGreaterThan(1);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(1024 * 1024);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(pixels.byteLength);
      expect(bufferBodies).toBe(0);
    } finally { await decoder.close(); }
    expect(browser.close).toHaveBeenCalledOnce();
  });
  it('returns a decode refusal only when the browser rejects the photo data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('test')));
    const bitmap = vi.fn()
      .mockRejectedValueOnce(new DOMException('The source image could not be decoded.', 'InvalidStateError'))
      .mockRejectedValueOnce(new TypeError('unexpected decoder error'));
    vi.stubGlobal('createImageBitmap', bitmap);
    const decoder = await startBrowserColorDecoder();
    try {
      const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
      await expect(decoder.decodeToSrgb(bytes, 'jpeg')).resolves.toEqual({ ok: false, reason: 'decode-failed: invalid image data' });
      await expect(decoder.decodeToSrgb(bytes, 'jpeg')).rejects.toThrow('unexpected decoder error');
    } finally { await decoder.close(); }
  });
  it('withholds incomplete pixels even when each request received a successful response', async () => {
    const pixels = new Uint8Array(8 * 8 * 4).fill(255);
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
      const body = options?.body;
      return originalFetch(new URL(url, browser.origin), body instanceof Blob
        ? { ...options, body: body.slice(0, body.size - 1) } : options);
    });
    vi.stubGlobal('createImageBitmap', async () => ({ width: 8, height: 8, close: vi.fn() }));
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return { drawImage: vi.fn(), getImageData: () => ({ data: pixels }) }; }
    });
    const decoder = await startBrowserColorDecoder();
    try {
      await expect(decoder.decodeToSrgb(new Uint8Array([0xff, 0xd8, 0xff]), 'jpeg'))
        .rejects.toThrow('sRGB pixel buffer size mismatch');
    } finally { await decoder.close(); }
  });

});
