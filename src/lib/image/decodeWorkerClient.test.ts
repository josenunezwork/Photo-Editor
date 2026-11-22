import { afterEach, describe, expect, it, vi } from 'vitest';
import { createImageDecodeSession, decodeImageInWorker } from './decodeWorkerClient';

const request = { file: new File(['image'], 'photo.jpg'), width: 8000, height: 6000, resized: false, preview: false };

afterEach(() => vi.unstubAllGlobals());

describe('worker decode ownership', () => {
  it('keeps the existing decoder fallback when workers are unavailable', async () => {
    vi.stubGlobal('Worker', undefined);
    expect(await decodeImageInWorker(request)).toBeNull();
  });

  it.each([false, true])('transfers the %s preview request and terminates after the reply', async (preview) => {
    const bitmap = { width: 8000, height: 6000 };
    const terminate = vi.fn();
    const post = vi.fn();
    class DecodeWorker {
      onmessage?: (event: { data: { bitmap: typeof bitmap } }) => void;
      terminate = terminate;
      postMessage(value: unknown) { post(value); queueMicrotask(() => this.onmessage?.({ data: { bitmap } })); }
    }
    vi.stubGlobal('Worker', DecodeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    expect(await decodeImageInWorker({ ...request, preview })).toEqual({ bitmap });
    expect(post).toHaveBeenCalledWith({ ...request, preview });
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('rejects decode errors and releases the worker', async () => {
    const terminate = vi.fn();
    class DecodeWorker {
      onmessage?: (event: { data: { error: string } }) => void;
      terminate = terminate;
      postMessage() { queueMicrotask(() => this.onmessage?.({ data: { error: 'Corrupt image' } })); }
    }
    vi.stubGlobal('Worker', DecodeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    await expect(decodeImageInWorker(request)).rejects.toThrow('Corrupt image');
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('reuses one batch worker across files, including after a refused decode', async () => {
    const bitmap = { width: 100, height: 80 };
    const start = vi.fn();
    const terminate = vi.fn();
    class DecodeWorker {
      onmessage?: (event: { data: { bitmap: typeof bitmap } | { error: string } }) => void;
      constructor() { start(); }
      terminate = terminate;
      postMessage(value: typeof request) {
        const data = value.file.name === 'bad.jpg' ? { error: 'Corrupt image' } : { bitmap };
        queueMicrotask(() => this.onmessage?.({ data }));
      }
    }
    vi.stubGlobal('Worker', DecodeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    const decoder = createImageDecodeSession();
    expect(await decoder.decode(request)).toEqual({ bitmap });
    await expect(decoder.decode({ ...request, file: new File([], 'bad.jpg') })).rejects.toThrow('Corrupt image');
    expect(await decoder.decode(request)).toEqual({ bitmap });
    expect(start).toHaveBeenCalledOnce();
    expect(terminate).not.toHaveBeenCalled();
    decoder.dispose();
    expect(terminate).toHaveBeenCalledOnce();
  });
});
