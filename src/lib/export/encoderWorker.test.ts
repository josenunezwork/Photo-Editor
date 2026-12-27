import { afterEach, describe, expect, it, vi } from 'vitest';

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: { data: { id: number; blob: Blob; thumbnailPending?: boolean; thumbnail?: boolean } }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn((request: { id: number }, _transfer?: Transferable[]) => {
    queueMicrotask(() => this.onmessage?.({ data: { id: request.id, blob: new Blob(['encoded']) } }));
  });
  constructor() { FakeWorker.instances.push(this); }
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); FakeWorker.instances = []; });
describe('export encoding worker boundary', () => {
  it.each(['thumbnail', 'abort'])('keeps only the bounded overview decoder alive after size publication, then handles %s', async finish => {
    class HeldWorker extends FakeWorker { postMessage = vi.fn(); }
    vi.stubGlobal('Worker', HeldWorker);
    const { encodePreviewInWorker } = await import('./encoderWorker');
    const controller = new AbortController(), thumbnail = vi.fn();
    const result = encodePreviewInWorker({ width: 8000, height: 6000, data: new Uint8Array(4) }, { format: 'png' }, controller.signal, thumbnail);
    const worker = FakeWorker.instances[0]!;
    const full = new Blob(['full']);
    worker.onmessage?.({ data: { id: 1, blob: full, thumbnailPending: true } });
    expect((await result).blob).toBe(full);
    expect(worker.terminate).not.toHaveBeenCalled();
    if (finish === 'abort') controller.abort();
    else worker.onmessage?.({ data: { id: 1, blob: new Blob(['overview']), thumbnail: true } });
    // A canceled overview stops its CPU work; a finished one leaves the worker idle for the next preview.
    expect(worker.terminate).toHaveBeenCalledTimes(finish === 'abort' ? 1 : 0);
    expect(thumbnail).toHaveBeenCalledTimes(finish === 'abort' ? 0 : 1);
    void encodePreviewInWorker({ width: 2, height: 2, data: new Uint8Array(16) }, { format: 'png' }, new AbortController().signal);
    expect(FakeWorker.instances).toHaveLength(finish === 'abort' ? 2 : 1);
  });
  it('transfers owned buffers and leaves borrowed buffers with the caller', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { encodeInWorker } = await import('./encoderWorker');
    const pixels = { width: 1, height: 1, data: new Uint8Array([200, 100, 37, 8]) };
    await encodeInWorker(pixels, { format: 'png' });
    expect(FakeWorker.instances[0]!.postMessage.mock.calls[0]![1]).toEqual([]);
    await encodeInWorker(pixels, { format: 'png' }, true);
    expect(FakeWorker.instances[0]!.postMessage.mock.calls[1]![1]).toEqual([pixels.data.buffer]);
  });
  it('cancels both sampled and full pixel encodes without touching the delivery worker', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { encodeInWorker, encodePreviewInWorker } = await import('./encoderWorker');
    const pixels = { width: 1, height: 1, data: new Uint8Array(4) };
    await encodeInWorker(pixels, { format: 'png' });
    for (const input of [pixels, { visible: pixels, tiles: Array(25).fill(pixels), width: 6000, height: 4000 }]) {
      const controller = new AbortController();
      const request = encodePreviewInWorker(input, { format: 'webp' }, controller.signal);
      const worker = FakeWorker.instances.at(-1)!;
      controller.abort();
      await expect(request).rejects.toThrow('Preview canceled');
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
    expect(FakeWorker.instances[0]!.terminate).not.toHaveBeenCalled();
  });
  it('terminates an obsolete preview without affecting the delivery encoder', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { encodeBlobInWorker } = await import('./encoderWorker');
    const controller = new AbortController();
    const request = encodeBlobInWorker(new Blob(), { format: 'jpeg' }, controller.signal);
    controller.abort();
    await expect(request).rejects.toThrow('Preview canceled');
    expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalled();
  });
});

describe('cancelable delivery', () => {
  it('terminates only its own worker and refuses an already canceled request', async () => {
    class HeldWorker extends FakeWorker { postMessage = vi.fn((_request: { id: number }, _transfer?: Transferable[]) => {}); }
    vi.stubGlobal('Worker', HeldWorker);
    const { encodeCancelableInWorker } = await import('./encoderWorker');
    const controller = new AbortController();
    const pixels = { width: 2, height: 2, data: new Uint8Array(16) };
    const result = encodeCancelableInWorker(pixels, { format: 'jpeg' }, controller.signal, true);
    const worker = FakeWorker.instances[0]!;
    expect(worker.postMessage.mock.calls[0]![1]).toEqual([pixels.data.buffer]);
    controller.abort();
    await expect(result).rejects.toThrow('Export canceled.');
    expect(worker.terminate).toHaveBeenCalledOnce();
    await expect(encodeCancelableInWorker(pixels, { format: 'jpeg' }, controller.signal)).rejects.toThrow('Export canceled.');
    expect(FakeWorker.instances).toHaveLength(1);
  });
});

describe('pooled export encoding', () => {
  it('runs concurrent exports on separate workers and Stop ends only its own', async () => {
    class HeldWorker extends FakeWorker { postMessage = vi.fn((_request: { id: number }, _transfer?: Transferable[]) => {}); }
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
    vi.stubGlobal('Worker', HeldWorker);
    const { encodeInWorker, encodeCancelableInWorker } = await import('./encoderWorker');
    const pixels = { width: 2, height: 2, data: new Uint8Array(16) };
    const controller = new AbortController();
    const kept = encodeInWorker(pixels, { format: 'png' });
    const stopped = encodeCancelableInWorker(pixels, { format: 'jpeg' }, controller.signal);
    expect(FakeWorker.instances).toHaveLength(2);
    controller.abort();
    await expect(stopped).rejects.toThrow('Export canceled.');
    expect(FakeWorker.instances[1]!.terminate).toHaveBeenCalledOnce();
    expect(FakeWorker.instances[0]!.terminate).not.toHaveBeenCalled();
    const first = FakeWorker.instances[0]!;
    first.onmessage?.({ data: { id: first.postMessage.mock.calls[0]![0].id, blob: new Blob(['kept']) } });
    expect(await (await kept).text()).toBe('kept');
  });
});

describe('warmed export preview worker lifecycle', () => {
  it('terminates an unclaimed warmed worker on disposeWarmExportSampleEncoder and after 15 s idle', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    const {
      EXPORT_SAMPLE_WORKER_IDLE_MS,
      warmExportSampleEncoder,
      disposeWarmExportSampleEncoder,
    } = await import('./encoderWorker');

    warmExportSampleEncoder();
    expect(FakeWorker.instances).toHaveLength(1);
    disposeWarmExportSampleEncoder();
    expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalledOnce();

    // Re-warm and let the 15 s idle timer expire.
    warmExportSampleEncoder();
    expect(FakeWorker.instances).toHaveLength(2);
    vi.advanceTimersByTime(EXPORT_SAMPLE_WORKER_IDLE_MS - 1);
    expect(FakeWorker.instances[1]!.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(FakeWorker.instances[1]!.terminate).toHaveBeenCalledOnce();
  });

  it('cancels the idle timer when encodePreviewInWorker claims the warmed worker, and retires unclaimed workers on pagehide', async () => {
    vi.useFakeTimers();
    class HeldWorker extends FakeWorker { postMessage = vi.fn(); }
    const fakeWindow = new EventTarget();
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('Worker', HeldWorker);
    const {
      EXPORT_SAMPLE_WORKER_IDLE_MS,
      warmExportSampleEncoder,
      encodePreviewInWorker,
    } = await import('./encoderWorker');

    warmExportSampleEncoder();
    const claimed = FakeWorker.instances[0]!;
    const controller = new AbortController();
    const preview = encodePreviewInWorker({ width: 2, height: 2, data: new Uint8Array(16) }, { format: 'webp' }, controller.signal);
    expect(FakeWorker.instances).toHaveLength(1);

    // Advancing past 15 s must not kill the claimed preview worker while it is still running.
    vi.advanceTimersByTime(EXPORT_SAMPLE_WORKER_IDLE_MS * 2);
    expect(claimed.terminate).not.toHaveBeenCalled();
    claimed.onmessage?.({ data: { id: 1, blob: new Blob(['preview']) } });
    await expect(preview).resolves.toMatchObject({ blob: expect.any(Blob) });
    // Finished, it is the idle worker again and retires on the same idle timer.
    expect(claimed.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(EXPORT_SAMPLE_WORKER_IDLE_MS);
    expect(claimed.terminate).toHaveBeenCalledOnce();

    // An unclaimed warmed worker terminates immediately on pagehide.
    warmExportSampleEncoder();
    const idleWorker = FakeWorker.instances[1]!;
    fakeWindow.dispatchEvent(new Event('pagehide'));
    expect(idleWorker.terminate).toHaveBeenCalledOnce();
  });
});

describe('exact straight-alpha PNG worker encoding', () => {
  it('routes encodeExactPngInWorker and encodeExactPngsInWorker through exportEncodePool with exactPng: true and zero buffer transfers', async () => {
    const { encodeRgba8Png } = await import('./pngWriter');
    const requests: Array<{ request: { id: number; exactPng?: boolean; pixels?: { width: number; height: number; data: Uint8Array }; options: { format: string } }; transfer?: Transferable[] }> = [];
    class ExactFakeWorker {
      static instances: ExactFakeWorker[] = [];
      onmessage: ((event: { data: { id: number; blob: Blob } }) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      postMessage = vi.fn((request: { id: number; exactPng?: boolean; pixels?: { width: number; height: number; data: Uint8Array }; options: { format: string } }, transfer?: Transferable[]) => {
        requests.push({ request, transfer });
        const bytes = encodeRgba8Png(request.pixels!);
        queueMicrotask(() => this.onmessage?.({ data: { id: request.id, blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }) } }));
      });
      constructor() { ExactFakeWorker.instances.push(this); }
    }
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
    vi.stubGlobal('Worker', ExactFakeWorker);

    const { encodeExactPngInWorker, encodeExactPngsInWorker, exportEncodePool } = await import('./encoderWorker');
    try {
      const lowAlpha = { width: 2, height: 1, data: new Uint8Array([200, 100, 37, 1, 15, 240, 88, 3]) };
      const second = { width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) };

      const single = await encodeExactPngInWorker(lowAlpha);
      expect(single).toEqual(encodeRgba8Png(lowAlpha));
      expect(requests).toHaveLength(1);
      expect(requests[0]!.request).toMatchObject({ exactPng: true, options: { format: 'png' } });
      expect(requests[0]!.transfer).toEqual([]);
      expect(lowAlpha.data.byteLength).toBe(8);

      // Parallel batch dispatches across separate pool workers concurrently without transferring buffers.
      const batch = await encodeExactPngsInWorker([lowAlpha, second]);
      expect(ExactFakeWorker.instances.length).toBeGreaterThanOrEqual(2);
      expect(batch).toEqual([encodeRgba8Png(lowAlpha), encodeRgba8Png(second)]);
      expect(requests[1]!.request.exactPng).toBe(true);
      expect(requests[2]!.request.exactPng).toBe(true);
      expect(requests[1]!.transfer).toEqual([]);
      expect(requests[2]!.transfer).toEqual([]);
    } finally {
      exportEncodePool().dispose();
    }
  });

  it('cancels in-flight sibling workers when one job fails and encodes the batch inline instead', async () => {
    class FailingPairWorker {
      static instances: FailingPairWorker[] = [];
      onmessage: ((event: { data: { id: number; error?: string; blob?: Blob } }) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      postMessage = vi.fn((request: { id: number }) => {
        if (FailingPairWorker.instances[0] === this) {
          queueMicrotask(() => this.onmessage?.({ data: { id: request.id, error: 'encode failed' } }));
        }
      });
      constructor() { FailingPairWorker.instances.push(this); }
    }
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
    vi.stubGlobal('Worker', FailingPairWorker);

    const { encodeExactPngInWorker, encodeExactPngsInWorker, exportEncodePool } = await import('./encoderWorker');
    try {
      const a = { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) };
      const b = { width: 1, height: 1, data: new Uint8Array([4, 5, 6, 255]) };
      const { encodeRgba8Png } = await import('./pngWriter');
      await expect(encodeExactPngsInWorker([a, b])).resolves.toEqual([encodeRgba8Png(a), encodeRgba8Png(b)]);
      await expect(encodeExactPngInWorker(a)).resolves.toEqual(encodeRgba8Png(a));
      expect(FailingPairWorker.instances).toHaveLength(2);
      expect(FailingPairWorker.instances[1]!.terminate).toHaveBeenCalledOnce();
    } finally {
      exportEncodePool().dispose();
    }
  });

  it('falls back inline to encodeRgba8Png when Worker is absent and matches bit-for-bit including low-alpha straight RGB', async () => {
    vi.stubGlobal('Worker', undefined);
    const { encodeRgba8Png } = await import('./pngWriter');
    const { encodeExactPngInWorker, encodeExactPngsInWorker } = await import('./encoderWorker');

    const lowAlpha = { width: 2, height: 1, data: new Uint8Array([200, 100, 37, 1, 9, 180, 250, 2]) };
    const opaque = { width: 1, height: 2, data: new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]) };

    expect(await encodeExactPngInWorker(lowAlpha)).toEqual(encodeRgba8Png(lowAlpha));
    expect(await encodeExactPngsInWorker([lowAlpha, opaque])).toEqual([
      encodeRgba8Png(lowAlpha),
      encodeRgba8Png(opaque),
    ]);
  });

  /** Runs the real worker module's message handler for one exact PNG request. */
  async function runExactPngWorker(pixels: { width: number; height: number; data: Uint8Array } | undefined, prepare?: (wasm: typeof import('./pngWasmEncode')) => void) {
    const posted: Array<{ id: number; blob?: Blob; error?: string }> = [];
    const scope = globalThis as { onmessage?: unknown; postMessage?: unknown };
    const { onmessage: originalOnMessage, postMessage: originalPostMessage } = scope;
    vi.stubGlobal('self', { name: 'export' });
    scope.postMessage = (message: { id: number; blob?: Blob; error?: string }) => { posted.push(message); };
    try {
      vi.resetModules();
      await import('./exportEncode.worker');
      const wasm = await import('./pngWasmEncode');
      prepare?.(wasm);
      (scope.onmessage as (event: MessageEvent) => void)({ data: { id: 1, pixels, options: { format: 'png' }, exactPng: true } } as MessageEvent);
      await vi.waitFor(() => { expect(posted).toHaveLength(1); });
      return { error: posted[0]!.error, bytes: posted[0]!.blob && new Uint8Array(await posted[0]!.blob.arrayBuffer()), wasmCalls: wasm.pngWasmEncodeCalls() };
    } finally {
      scope.onmessage = originalOnMessage;
      scope.postMessage = originalPostMessage;
    }
  }

  /** Every alpha value, each with colour that premultiplying would lose; alpha 0 included. */
  function straightAlphaPixels(width: number, height: number) {
    const data = new Uint8Array(width * height * 4);
    for (let at = 0, pixel = 0; at < data.length; at += 4, pixel += 1) {
      data.set([(pixel * 7 + 13) & 255, (pixel * 31 + 5) & 255, (pixel >> 3) & 255, pixel % 3 === 0 ? 0 : pixel & 255], at);
    }
    return { width, height, data };
  }

  function pngChunks(bytes: Uint8Array): Array<{ type: string; data: Uint8Array }> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunks: Array<{ type: string; data: Uint8Array }> = [];
    for (let at = 8; at < bytes.length;) {
      const length = view.getUint32(at);
      chunks.push({ type: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), data: bytes.subarray(at + 8, at + 8 + length) });
      at += length + 12;
    }
    return chunks;
  }

  it.each([[1, 1], [67, 41], [256, 128]])('saves a %ix%i exact PNG through the wasm encoder with every hidden colour and the same header and chunk kinds as the JS writer', async (width, height) => {
    const { encodeRgba8Png } = await import('./pngWriter');
    const { decodePngPixels } = await import('@/lib/image/pngDecoder');
    const source = straightAlphaPixels(width, height);
    const { bytes, error, wasmCalls } = await runExactPngWorker(source);
    expect(error).toBeUndefined();
    expect(wasmCalls).toBe(1);
    const decoded = await decodePngPixels(bytes!);
    expect([decoded.width, decoded.height]).toEqual([width, height]);
    expect(Buffer.from(decoded.data).equals(Buffer.from(source.data))).toBe(true);
    const wasm = pngChunks(bytes!), js = pngChunks(encodeRgba8Png(source));
    expect([...new Set(wasm.map(chunk => chunk.type))]).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect([...new Set(js.map(chunk => chunk.type))]).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(wasm[0]!.data).toEqual(js[0]!.data);
  });

  it('writes the JS encoder\'s exact bytes when the wasm encoder cannot load', async () => {
    const { encodeRgba8Png } = await import('./pngWriter');
    const source = straightAlphaPixels(33, 9);
    const { bytes, wasmCalls } = await runExactPngWorker(source, wasm => wasm.setPngWasmSourceForTests(() => Promise.reject(new Error('offline'))));
    expect(wasmCalls).toBe(0);
    expect(bytes).toEqual(encodeRgba8Png(source));
  });

  it('refuses missing, mis-sized and oversized pixels before either encoder runs', async () => {
    expect((await runExactPngWorker(undefined)).error).toBe('There are no pixels to export.');
    const missized = await runExactPngWorker({ width: 2, height: 2, data: new Uint8Array(12) });
    expect(missized.error).toContain('does not match PNG image dimensions');
    const oversized = await runExactPngWorker({ width: 32_768, height: 1, data: new Uint8Array(32_768 * 4) });
    expect(oversized.error).toContain('exceed the maximum supported size');
    expect(missized.wasmCalls + oversized.wasmCalls).toBe(0);
  });
});

describe('preview worker reuse (Quality drag)', () => {
  it('encodes 20 settled previews on one worker, terminates a canceled one, and ignores an older answer', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { encodePreviewInWorker, disposeWarmExportSampleEncoder } = await import('./encoderWorker');
    const pixels = { width: 2, height: 2, data: new Uint8Array(16) };
    for (let tick = 1; tick <= 20; tick += 1) {
      await encodePreviewInWorker(pixels, { format: 'jpeg', quality: tick / 100 }, new AbortController().signal);
    }
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0]!.postMessage).toHaveBeenCalledTimes(20);
    expect(FakeWorker.instances[0]!.terminate).not.toHaveBeenCalled();

    class HeldWorker extends FakeWorker { postMessage = vi.fn(); }
    disposeWarmExportSampleEncoder();
    vi.stubGlobal('Worker', HeldWorker);
    const controller = new AbortController();
    const canceled = encodePreviewInWorker(pixels, { format: 'jpeg' }, controller.signal);
    const held = FakeWorker.instances.at(-1)!;
    controller.abort();
    await expect(canceled).rejects.toThrow('Preview canceled');
    expect(held.terminate).toHaveBeenCalledOnce();

    const latest = encodePreviewInWorker(pixels, { format: 'jpeg' }, new AbortController().signal);
    const worker = FakeWorker.instances.at(-1)!;
    const id = (worker.postMessage.mock.calls[0]![0] as { id: number }).id;
    worker.onmessage?.({ data: { id: id - 1, blob: new Blob(['older']) } });
    worker.onmessage?.({ data: { id, blob: new Blob(['newest']) } });
    expect(await (await latest).blob.text()).toBe('newest');
  });

  it('asks the worker to keep the resampled pixels and sizes the overview from the source', async () => {
    class HeldWorker extends FakeWorker { postMessage = vi.fn(); }
    vi.stubGlobal('Worker', HeldWorker);
    const { encodePreviewInWorker } = await import('./encoderWorker');
    const resampled = { width: 2048, height: 1365, data: new Uint8Array(4) };
    void encodePreviewInWorker(resampled, { format: 'png' }, new AbortController().signal, vi.fn(), { sourceLongEdge: 6000 });
    void encodePreviewInWorker({ width: 6000, height: 4000, data: new Uint8Array(4) }, { format: 'png' }, new AbortController().signal, undefined, { keepResampled: true });
    expect(FakeWorker.instances[0]!.postMessage.mock.calls[0]![0]).toMatchObject({ previewMaxEdge: 960 });
    expect(FakeWorker.instances[0]!.postMessage.mock.calls[0]![0]).not.toHaveProperty('keepResampled');
    expect(FakeWorker.instances[1]!.postMessage.mock.calls[0]![0]).toMatchObject({ keepResampled: true });
  });
});

describe('preview fallback encode (no canvas pixels) reuses one worker', () => {
  it('encodes 20 blob previews on one worker, and a failed or crashed one never poisons the next', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { encodeBlobInWorker, disposeWarmExportSampleEncoder } = await import('./encoderWorker');
    for (let tick = 1; tick <= 20; tick += 1) {
      expect(await (await encodeBlobInWorker(new Blob(['png']), { format: 'jpeg', quality: tick / 100 })).text()).toBe('encoded');
    }
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0]!.postMessage).toHaveBeenCalledTimes(20);
    expect(FakeWorker.instances[0]!.terminate).not.toHaveBeenCalled();

    // An error answer and a crash each retire that worker; the next preview gets a fresh one and succeeds.
    for (const how of ['error answer', 'crash'] as const) {
      const before = FakeWorker.instances.length;
      const broken = FakeWorker.instances.at(-1)!;
      broken.postMessage.mockImplementationOnce((request: { id: number }) => queueMicrotask(() => {
        if (how === 'crash') broken.onerror?.();
        else (broken.onmessage as unknown as (event: { data: object }) => void)({ data: { id: request.id, error: 'decode failed' } });
      }));
      await expect(encodeBlobInWorker(new Blob(['png']), { format: 'jpeg' })).rejects.toThrow();
      expect(broken.terminate).toHaveBeenCalledOnce();
      expect(await (await encodeBlobInWorker(new Blob(['png']), { format: 'jpeg' })).text()).toBe('encoded');
      expect(FakeWorker.instances).toHaveLength(before + 1);
    }

    // An older answer is ignored.
    class HeldWorker extends FakeWorker { postMessage = vi.fn(); }
    disposeWarmExportSampleEncoder();
    vi.stubGlobal('Worker', HeldWorker);
    const latest = encodeBlobInWorker(new Blob(['png']), { format: 'jpeg' });
    const held = FakeWorker.instances.at(-1)!;
    const id = (held.postMessage.mock.calls[0]![0] as { id: number }).id;
    held.onmessage?.({ data: { id: id - 1, blob: new Blob(['older']) } });
    held.onmessage?.({ data: { id, blob: new Blob(['newest']) } });
    expect(await (await latest).text()).toBe('newest');

    // Closing the dialog retires the idle worker.
    expect(held.terminate).not.toHaveBeenCalled();
    disposeWarmExportSampleEncoder();
    expect(held.terminate).toHaveBeenCalledOnce();
  });
});

describe('export bytes stay pinned (preview changes never reach the written file)', () => {
  function drawn(width: number, height: number) {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      const p = i / 4, x = p % width, y = Math.floor(p / width);
      data[i] = (x * 23 + y * 7) & 255; data[i + 1] = (x * 3 + y * 31) & 255; data[i + 2] = (x * y * 5) & 255;
      data[i + 3] = x < 4 ? 128 : 255;
    }
    return { width, height, data };
  }

  it.each([
    // JPEG is written by our own encoder, which runs without a browser canvas.
    ['jpeg', { format: 'jpeg', quality: 0.95 }],
    ['png', { format: 'png' }],
    ['tiff', { format: 'tiff' }],
  ] as const)('runs the export worker on a drawn photo and writes the pinned %s bytes', async (format, options) => {
    const { createHash } = await import('node:crypto');
    const posted: Array<{ id: number; blob?: Blob; error?: string }> = [];
    const originalOnMessage = (globalThis as { onmessage?: unknown }).onmessage;
    const originalPostMessage = (globalThis as { postMessage?: unknown }).postMessage;
    vi.stubGlobal('self', { name: 'export' });
    (globalThis as { postMessage?: (msg: (typeof posted)[number]) => void }).postMessage = (msg) => { posted.push(msg); };
    try {
      vi.resetModules();
      await import('./exportEncode.worker');
      const onmessage = (globalThis as { onmessage: (ev: MessageEvent) => void }).onmessage;
      onmessage({ data: { id: 1, pixels: drawn(23, 17), options: { ...options, metadataPolicy: 'strip-all' } } } as MessageEvent);
      await vi.waitFor(() => { expect(posted).toHaveLength(1); });
      expect(posted[0]!.error).toBeUndefined();
      const bytes = new Uint8Array(await posted[0]!.blob!.arrayBuffer());
      expect({ format, sha256: createHash('sha256').update(bytes).digest('hex') }).toEqual({ format, sha256: PINNED_EXPORT_SHA256[format] });
    } finally {
      (globalThis as { onmessage?: unknown }).onmessage = originalOnMessage;
      (globalThis as { postMessage?: unknown }).postMessage = originalPostMessage;
    }
  });
});

// PNG and TIFF measured on main at a6b63c3875; JPEG since our own encoder writes it (native/jpeg-wasm/src/small.rs).
const PINNED_EXPORT_SHA256: Record<'jpeg' | 'png' | 'tiff', string> = {
  jpeg: '40057acf2fff85125ec44f19e4f9f286474689c07ffb6e3024ae05a20099add0',
  png: 'cace17aa64798908a5a6fa57af02bc2785f3a37af55090643226b7859aeaefa6',
  tiff: '9195b38b293a999594814443a8f99c8c7ef201167030a7922c21f5171e9bf6d7',
};

describe('overview failing after the size was published', () => {
  it.each(['error answer', 'worker crash'])('reports the %s to the caller instead of a lost rejection', async (how) => {
    class HeldWorker extends FakeWorker { postMessage = vi.fn(); }
    vi.stubGlobal('Worker', HeldWorker);
    const { encodePreviewInWorker } = await import('./encoderWorker');
    const failed = vi.fn(), thumbnail = vi.fn();
    const result = encodePreviewInWorker({ width: 3000, height: 2000, data: new Uint8Array(4) }, { format: 'jpeg' },
      new AbortController().signal, thumbnail, { onOverviewFailed: failed });
    const worker = FakeWorker.instances[0]!;
    worker.onmessage?.({ data: { id: 1, blob: new Blob(['file']), thumbnailPending: true } });
    await result;
    expect(failed).not.toHaveBeenCalled();
    if (how === 'error answer') (worker.onmessage as unknown as (event: { data: object }) => void)({ data: { id: 1, error: 'decode failed' } });
    else worker.onerror?.();
    expect(failed).toHaveBeenCalledOnce();
    expect(thumbnail).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});

describe('preview resampling kept between encodes', () => {
  function photo(width: number, height: number) {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      const p = i / 4, x = p % width, y = Math.floor(p / width);
      data[i] = (x * 37 + y * 11) & 255; data[i + 1] = (x * 5 + y * 29) & 255; data[i + 2] = (x * y) & 255;
      data[i + 3] = (x * 13 + y * 7) & 255;
    }
    return { width, height, data };
  }
  // The web preset scales only photos over 2048 px, so that case uses a long, thin one.
  const cases: Array<[string, import('./exportFormats').EncodeOptions]> = [
    ['long-edge resize, PNG', { format: 'png', resize: { mode: 'long-edge', value: 40 } }],
    ['web preset scale, TIFF', { format: 'tiff', preset: 'web', metadataPolicy: 'strip-location' }],
    ['percent resize, BMP with matte', { format: 'bmp', resize: { mode: 'percent', value: 55 }, flattenAlpha: true, matte: [255, 255, 255] }],
    ['square fit, PNG with transparent bars', { format: 'png', squareSize: 50 }],
    ['resize then square, TIFF with black bars', { format: 'tiff', scale: 0.75, squareSize: 30, flattenAlpha: true, matte: [0, 0, 0] }],
    ['same-size resize then square, PDF', { format: 'pdf', resize: { mode: 'long-edge', value: 64 }, squareSize: 33 }],
  ];

  it.each(cases)('encodes the kept pixels to the bytes the source gives: %s', async (_name, options) => {
    const { encodePixelsToBlob } = await import('./exportEncoders');
    const { exportResamplePlan, resampleExportPixels } = await import('./exportResample');
    const source = options.preset === 'web' ? photo(2100, 9) : photo(64, 41);
    const expected = new Uint8Array(await (await encodePixelsToBlob(source, options)).arrayBuffer());
    const plan = exportResamplePlan(source.width, source.height, options);
    expect(plan.resize !== null || plan.fit !== null).toBe(true);
    const kept = await resampleExportPixels(source, plan);
    for (const quality of [undefined, 0.5]) {
      // A later Quality reuses the kept pixels; the source encode with that Quality is the reference.
      const later = { ...options, ...(quality === undefined ? {} : { quality }) };
      const reference = quality === undefined ? expected
        : new Uint8Array(await (await encodePixelsToBlob(source, later)).arrayBuffer());
      const again = new Uint8Array(await (await encodePixelsToBlob(kept, exportResamplePlan(source.width, source.height, later).options)).arrayBuffer());
      expect(again).toEqual(reference);
    }
  });

  it('runs the worker keepResampled branch: same file bytes, resampled pixels returned once', async () => {
    const { encodePixelsToBlob } = await import('./exportEncoders');
    const posted: Array<{ id: number; blob?: Blob; error?: string; resampled?: { width: number; height: number; data: Uint8Array } }> = [];
    const originalOnMessage = (globalThis as { onmessage?: unknown }).onmessage;
    const originalPostMessage = (globalThis as { postMessage?: unknown }).postMessage;
    vi.stubGlobal('self', { name: 'export' });
    (globalThis as { postMessage?: (msg: (typeof posted)[number]) => void }).postMessage = (msg) => { posted.push(msg); };
    try {
      vi.resetModules();
      await import('./exportEncode.worker');
      const onmessage = (globalThis as { onmessage: (ev: MessageEvent) => void }).onmessage;
      const source = photo(64, 41);
      const options = { format: 'png' as const, resize: { mode: 'long-edge' as const, value: 40 } };
      onmessage({ data: { id: 1, pixels: source, options, keepResampled: true } } as MessageEvent);
      onmessage({ data: { id: 2, pixels: source, options: { format: 'png' } , keepResampled: true } } as MessageEvent);
      await vi.waitFor(() => { expect(posted).toHaveLength(2); });
      const first = posted.find((message) => message.id === 1)!, second = posted.find((message) => message.id === 2)!;
      expect(new Uint8Array(await first.blob!.arrayBuffer())).toEqual(new Uint8Array(await (await encodePixelsToBlob(source, options)).arrayBuffer()));
      expect(first.resampled).toMatchObject({ width: 40, height: 26 });
      // Nothing to resample: no pixels come back.
      expect(second.resampled).toBeUndefined();
    } finally {
      (globalThis as { onmessage?: unknown }).onmessage = originalOnMessage;
      (globalThis as { postMessage?: unknown }).postMessage = originalPostMessage;
    }
  });
});
