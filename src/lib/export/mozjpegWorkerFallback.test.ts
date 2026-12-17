// pf-mozjpeg round 3: a failed or unneeded lazy glue import never fails or slows an export.
import { afterEach, describe, expect, it, vi } from 'vitest';

type Posted = { id: number; blob?: Blob; error?: string };

function gradient(width: number, height: number): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = (i * 7) & 255; data[i * 4 + 1] = (i * 3) & 255; data[i * 4 + 2] = (i * 11) & 255; data[i * 4 + 3] = 255;
  }
  return { width, height, data };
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
      await vi.waitFor(() => { expect(posted.length).toBe(id); });
    }
    return posted;
  } finally {
    (globalThis as { onmessage?: unknown }).onmessage = originalOnMessage;
    (globalThis as { postMessage?: unknown }).postMessage = originalPostMessage;
  }
}

afterEach(() => { vi.doUnmock('./mozjpegRegister'); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('exportEncode.worker mozjpeg glue loading', () => {
  it('falls back to a valid standard JPEG when the glue import rejects, and does not retry the import', async () => {
    let attempts = 0;
    vi.doMock('./mozjpegRegister', () => { attempts += 1; throw new Error('Failed to fetch dynamically imported module'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const posted = await runWorker({ format: 'jpeg', quality: 0.95, jpegCompression: 'mozjpeg', omitColorProfile: true }, 2);
    for (const response of posted) {
      expect(response.error).toBeUndefined();
      const bytes = new Uint8Array(await response.blob!.arrayBuffer());
      expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    }
    expect(attempts).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('does not import the glue for a non-JPEG export that carries jpegCompression', async () => {
    let attempts = 0;
    vi.doMock('./mozjpegRegister', () => { attempts += 1; return {}; });
    const posted = await runWorker({ format: 'png', jpegCompression: 'mozjpeg' });
    expect(posted[0]!.error).toBeUndefined();
    expect(attempts).toBe(0);
  });
});
