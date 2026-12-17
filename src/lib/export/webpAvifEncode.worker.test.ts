// pf-webpavif: the export worker reaches the libwebp chunk only after the canvas declines WebP, and a failed chunk load
// is one warning and the existing refusal, never a crash or a PNG under the WebP name.
import { afterEach, describe, expect, it, vi } from 'vitest';

type Posted = { id: number; blob?: Blob; error?: string };

function gradient(width: number, height: number): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = (i * 7) & 255; data[i * 4 + 1] = (i * 3) & 255; data[i * 4 + 2] = (i * 11) & 255; data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** `writes` is what the canvas hands back for every requested type: PNG (Safari) or WebP (Chrome). */
function installCanvas(writes: 'png' | 'webp'): void {
  class FakeImageData {
    data: Uint8ClampedArray; width: number; height: number;
    constructor(data: Uint8ClampedArray, width: number, height: number) { this.data = data; this.width = width; this.height = height; }
  }
  class FakeCanvas {
    width: number; height: number;
    constructor(width: number, height: number) { this.width = width; this.height = height; }
    getContext() { return { putImageData: () => undefined }; }
    convertToBlob() {
      const riff = [0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
      return Promise.resolve(writes === 'png'
        ? new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' })
        : new Blob([new Uint8Array(riff)], { type: 'image/webp' }));
    }
  }
  vi.stubGlobal('ImageData', FakeImageData);
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
}

async function runWorker(options: Record<string, unknown>, requests = 1): Promise<Posted[]> {
  const posted: Posted[] = [];
  const originalOnMessage = (globalThis as { onmessage?: unknown }).onmessage;
  const originalPostMessage = (globalThis as { postMessage?: unknown }).postMessage;
  vi.stubGlobal('self', { name: 'export' });
  (globalThis as { postMessage?: (msg: Posted) => void }).postMessage = (msg) => { posted.push(msg); };
  try {
    vi.resetModules();
    await import('./exportEncode.worker');
    const onmessage = (globalThis as { onmessage: (ev: MessageEvent) => void }).onmessage;
    for (let id = 1; id <= requests; id += 1) {
      onmessage({ data: { id, pixels: gradient(32, 24), options } } as MessageEvent);
      await vi.waitFor(() => { expect(posted.length).toBe(id); }, { timeout: 5000 });
    }
    return posted;
  } finally {
    (globalThis as { onmessage?: unknown }).onmessage = originalOnMessage;
    (globalThis as { postMessage?: unknown }).postMessage = originalPostMessage;
  }
}

afterEach(() => { vi.doUnmock('./webpAvifEncode'); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('exportEncode.worker lossy WebP fallback', () => {
  it('a PNG-only canvas gets a real WebP from the lazily imported libwebp encoder', async () => {
    installCanvas('png');
    const posted = await runWorker({ format: 'webp', quality: 0.8, omitColorProfile: true });
    expect(posted[0]!.error).toBeUndefined();
    const bytes = new Uint8Array(await posted[0]!.blob!.arrayBuffer());
    expect(String.fromCharCode(...bytes.subarray(0, 4), ...bytes.subarray(8, 16))).toBe('RIFFWEBPVP8 ');
    expect(bytes.length).toBeGreaterThan(40);
  });

  it('a failed chunk load is one warning, the existing refusal, and no retry', async () => {
    installCanvas('png');
    let attempts = 0;
    vi.doMock('./webpAvifEncode', () => { attempts += 1; throw new Error('Failed to fetch dynamically imported module'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const posted = await runWorker({ format: 'webp', quality: 0.8, omitColorProfile: true }, 2);
    for (const response of posted) expect(response.error).toBe('This browser cannot save as WEBP. Choose PNG or JPEG.');
    expect(attempts).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a canvas that writes WebP never imports the chunk', async () => {
    installCanvas('webp');
    let attempts = 0;
    vi.doMock('./webpAvifEncode', () => { attempts += 1; return {}; });
    const posted = await runWorker({ format: 'webp', quality: 0.8, omitColorProfile: true });
    expect(posted[0]!.error).toBeUndefined();
    expect(attempts).toBe(0);
  });
});
