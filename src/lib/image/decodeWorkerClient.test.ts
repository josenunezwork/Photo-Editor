import { afterEach, describe, expect, it, vi } from 'vitest';
import { DECODE_STALL_BASE_MS, FOREIGN_BITMAP_WORKER_GRACE_MS, ImageDecodeStalledError, createImageDecodeSession, decodeImageInWorker, decodeStallTimeoutMs } from './decodeWorkerClient';

const request = { file: new File(['image'], 'photo.jpg'), width: 8000, height: 6000, resized: false, preview: false };

afterEach(() => vi.unstubAllGlobals());

describe('worker decode ownership', () => {
  it('keeps the existing decoder fallback when workers are unavailable', async () => {
    vi.stubGlobal('Worker', undefined);
    expect(await decodeImageInWorker(request)).toBeNull();
  });

  it.each([false, true])('transfers the %s preview request and keeps the worker alive while its bitmap is read', async (preview) => {
    vi.useFakeTimers();
    try {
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
      // A worker-made bitmap stops being readable ~300 ms after its worker ends; the caller uploads after the reply.
      await vi.advanceTimersByTimeAsync(1_000);
      expect(terminate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(FOREIGN_BITMAP_WORKER_GRACE_MS);
      expect(terminate).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('terminates at once after a pixel reply, which owns its memory', async () => {
    const terminate = vi.fn();
    class DecodeWorker {
      onmessage?: (event: { data: unknown }) => void;
      terminate = terminate;
      postMessage() { queueMicrotask(() => this.onmessage?.({ data: { pixels: { width: 1, height: 1, data: new Uint8Array(4) } } })); }
    }
    vi.stubGlobal('Worker', DecodeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
    const surface = await decodeImageInWorker(request);
    expect(surface?.pixels).toMatchObject({ width: 1, height: 1 });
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

describe('a decode worker that stops answering', () => {
  afterEach(() => vi.useRealTimers());

  function silentWorkers() {
    const started: { terminate: ReturnType<typeof vi.fn>; onmessageerror?: (() => void) | null }[] = [];
    let answer = false;
    class DecodeWorker {
      onmessage?: ((event: { data: unknown }) => void) | null;
      onmessageerror?: (() => void) | null;
      terminate = vi.fn();
      constructor() { started.push(this); }
      postMessage() { if (answer) queueMicrotask(() => this.onmessage?.({ data: { bitmap: { width: 1, height: 1 } } })); }
    }
    vi.stubGlobal('Worker', DecodeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    return { started, answerFromNowOn: () => { answer = true; } };
  }

  it('settles with a retryable stall after the size-scaled silence, then a fresh worker opens the next file', async () => {
    vi.useFakeTimers();
    const { started, answerFromNowOn } = silentWorkers();
    const decoder = createImageDecodeSession();
    const stalled = decoder.decode({ ...request, file: new File(['x'], 'big.png') });
    const outcome = stalled.then(() => 'resolved', (error: unknown) => error);
    const budget = decodeStallTimeoutMs(48);
    await vi.advanceTimersByTimeAsync(budget - 1);
    expect(await Promise.race([outcome, Promise.resolve('pending')])).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    const error = await outcome;
    expect(error).toBeInstanceOf(ImageDecodeStalledError);
    expect(error).toMatchObject({ retryable: true, fileName: 'big.png' });
    expect(started[0]?.terminate).toHaveBeenCalledOnce();
    answerFromNowOn();
    expect(await decoder.decode(request)).toEqual({ bitmap: { width: 1, height: 1 } });
    expect(started).toHaveLength(2);
    decoder.dispose();
  });

  it('settles a one-shot decode too, so an open never waits forever', async () => {
    vi.useFakeTimers();
    silentWorkers();
    const outcome = decodeImageInWorker(request).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(decodeStallTimeoutMs(48));
    expect(await outcome).toBeInstanceOf(ImageDecodeStalledError);
  });

  it('treats an unreadable reply as a failure and replaces the worker', async () => {
    const { started, answerFromNowOn } = silentWorkers();
    const decoder = createImageDecodeSession();
    const pending = decoder.decode(request);
    await vi.waitFor(() => expect(started[0]?.onmessageerror).toBeTypeOf('function'));
    started[0]?.onmessageerror?.();
    await expect(pending).rejects.toThrow('could not be read');
    answerFromNowOn();
    expect(await decoder.decode(request)).toEqual({ bitmap: { width: 1, height: 1 } });
    expect(started).toHaveLength(2);
  });

  it('allows a 100 MP decode at least two minutes before calling it stalled', () => {
    expect(decodeStallTimeoutMs(100)).toBeGreaterThanOrEqual(120_000);
    expect(decodeStallTimeoutMs(12)).toBeGreaterThan(DECODE_STALL_BASE_MS);
  });
});
