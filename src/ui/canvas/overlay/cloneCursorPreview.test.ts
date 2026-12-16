// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PixelBuffer } from '@/lib/export/encode';
import {
  CloneCursorPreview,
  MAX_CLONE_PREVIEW_SIZE,
  cloneCursorPreviewResolution,
} from './cloneCursorPreview';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makePixels(width: number, height: number, fillByte: number): PixelBuffer {
  return { width, height, data: new Uint8Array(width * height * 4).fill(fillByte) };
}

function createDrawContext() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    clip: vi.fn(),
    drawImage: vi.fn(),
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('cloneCursorPreviewResolution', () => {
  it('caps readback to the on-screen brush diameter and at most 256 px without upsampling', () => {
    expect(MAX_CLONE_PREVIEW_SIZE).toBe(256);
    // Zoomed out: 1200 px source brush shown at 60 px radius (120 px screen diameter, 1x DPR)
    expect(cloneCursorPreviewResolution(1200, 60, 1)).toBe(120);
    // Large brush at 1x zoom: capped at 256 px
    expect(cloneCursorPreviewResolution(1200, 600, 1)).toBe(256);
    expect(cloneCursorPreviewResolution(400, 200, 2)).toBe(256);
    // Zoomed in: never upsamples beyond source diameter
    expect(cloneCursorPreviewResolution(32, 128, 2)).toBe(32);
    // HiDPI scaling respected when below cap and source diameter
    expect(cloneCursorPreviewResolution(128, 20, 2)).toBe(80);
    expect(cloneCursorPreviewResolution(128, 64, 1)).toBe(128);
    // Degenerate inputs clamp safely to >= 1
    expect(cloneCursorPreviewResolution(0, 0, 1)).toBe(1);
  });
});

describe('CloneCursorPreview', () => {
  it('draws a clipped source swatch at the actual cursor diameter and caches readbacks', () => {
    const putImageData = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
    const context = createDrawContext();
    const read = vi.fn(() => ({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }));
    const preview = new CloneCursorPreview();
    preview.draw(context, 'source-a', read, 100, 80, 30);
    preview.draw(context, 'source-a', read, 120, 90, 30);
    expect(read).toHaveBeenCalledOnce();
    expect(putImageData).toHaveBeenCalledOnce();
    expect(context.globalAlpha).toBe(0.85);
    expect(context.arc).toHaveBeenLastCalledWith(120, 90, 30, 0, Math.PI * 2);
    expect(context.drawImage).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), 90, 60, 60, 60);
    preview.draw(context, 'source-b', read, 120, 90, 30);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reuses one canvas and one ImageData across hover pointer moves and resizes in place', () => {
    const putImageData = vi.fn();
    const origCreateElement = globalThis.document.createElement.bind(globalThis.document);
    let canvasCreates = 0;
    vi.spyOn(globalThis.document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
      if (tag === 'canvas') canvasCreates += 1;
      return origCreateElement(tag, options);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData } as unknown as CanvasRenderingContext2D);
    let imageDataCreates = 0;
    vi.stubGlobal('ImageData', class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {
        imageDataCreates += 1;
      }
    });

    const context = createDrawContext();
    const preview = new CloneCursorPreview();
    for (let i = 0; i < 20; i += 1) {
      preview.draw(context, `pos-${i}:64`, () => makePixels(64, 64, (i * 11) & 255), 100 + i, 80 + i, 32, 'doc:1:layer:false');
    }
    expect(canvasCreates).toBe(1);
    expect(imageDataCreates).toBe(1);
    expect(putImageData).toHaveBeenCalledTimes(20);

    // Changing dimensions reuses the same <canvas> and allocates one ImageData for the new size.
    for (let i = 0; i < 5; i += 1) {
      preview.draw(context, `pos-big-${i}:128`, () => makePixels(128, 128, 200), 150 + i, 90 + i, 64, 'doc:1:layer:false');
    }
    expect(canvasCreates).toBe(1);
    expect(imageDataCreates).toBe(2);
  });

  it('coalesces async reads with latest-wins scheduling (one read in flight, draws last completed swatch)', async () => {
    const uploadedBytes: number[] = [];
    const putImageData = vi.fn((image: ImageData) => {
      uploadedBytes.push(image.data[0] ?? -1);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });

    const context = createDrawContext();
    const preview = new CloneCursorPreview();
    const pending: Array<{ label: string; d: ReturnType<typeof deferred<PixelBuffer | null>> }> = [];
    const makeAsyncReader = (label: string) => vi.fn((_signal: AbortSignal) => {
      const d = deferred<PixelBuffer | null>();
      pending.push({ label, d });
      return d.promise;
    });

    const ctx = 'doc1:1:layer1:false';
    const r1 = makeAsyncReader('pos-1');
    const r2 = makeAsyncReader('pos-2');
    const r3 = makeAsyncReader('pos-3');
    const r4 = makeAsyncReader('pos-4');

    // First hover starts read #1; no swatch is ready to draw yet.
    preview.draw(context, 'pos-1', r1, 10, 10, 24, ctx);
    expect(pending).toHaveLength(1);
    expect(context.drawImage).not.toHaveBeenCalled();

    // Moves 2, 3, 4 arrive while read #1 is still in flight: coalesced, still only 1 read in flight.
    preview.draw(context, 'pos-2', r2, 20, 20, 24, ctx);
    preview.draw(context, 'pos-3', r3, 30, 30, 24, ctx);
    preview.draw(context, 'pos-4', r4, 40, 40, 24, ctx);
    expect(pending).toHaveLength(1);
    expect(r2).not.toHaveBeenCalled();
    expect(r3).not.toHaveBeenCalled();
    expect(r4).not.toHaveBeenCalled();

    // Read #1 resolves -> uploads pos-1, marks dirty, and starts ONLY pos-4 (pos-2 and pos-3 dropped).
    pending[0]!.d.resolve(makePixels(4, 4, 42));
    await Promise.resolve();
    await Promise.resolve();

    expect(uploadedBytes).toEqual([42]);
    expect(preview.consumeDirty()).toBe(true);
    expect(preview.consumeDirty()).toBe(false);
    expect(pending).toHaveLength(2);
    expect(pending[1]!.label).toBe('pos-4');

    // While pos-4 is in flight, draw() renders the last completed swatch (pos-1) at the latest cursor coords.
    preview.draw(context, 'pos-4', r4, 40, 40, 24, ctx);
    expect(context.drawImage).toHaveBeenCalledTimes(1);
    expect(context.arc).toHaveBeenLastCalledWith(40, 40, 24, 0, Math.PI * 2);

    // Read #2 (pos-4) resolves -> uploads pos-4 and triggers one repaint via consumeDirty().
    pending[1]!.d.resolve(makePixels(4, 4, 99));
    await Promise.resolve();
    await Promise.resolve();

    expect(uploadedBytes).toEqual([42, 99]);
    expect(preview.consumeDirty()).toBe(true);
    expect(preview.consumeDirty()).toBe(false);
    expect(pending).toHaveLength(2);
  });

  it.each([
    ['document.id', 'doc-a:1:layer-1:false', 'doc-b:1:layer-1:false'],
    ['document.revision', 'doc-a:1:layer-1:false', 'doc-a:2:layer-1:false'],
    ['layer.id', 'doc-a:1:layer-1:false', 'doc-a:1:layer-2:false'],
    ['cloneSampleMerged', 'doc-a:1:layer-1:false', 'doc-a:1:layer-1:true'],
  ])('drops pending completions and clears stale swatch when %s changes', async (_field, ctxA, ctxB) => {
    const uploadedBytes: number[] = [];
    const putImageData = vi.fn((image: ImageData) => {
      uploadedBytes.push(image.data[0] ?? -1);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });

    const context = createDrawContext();
    const preview = new CloneCursorPreview();

    // Populate initial swatch under ctxA.
    preview.draw(context, 'pos-0', () => makePixels(4, 4, 10), 50, 50, 20, ctxA);
    expect(uploadedBytes).toEqual([10]);
    expect(context.drawImage).toHaveBeenCalledTimes(1);

    // Start an async read under ctxA.
    const pendingA = deferred<PixelBuffer | null>();
    let signalA = null as AbortSignal | null;
    preview.draw(context, 'pos-1', (signal) => {
      signalA = signal;
      return pendingA.promise;
    }, 60, 60, 20, ctxA);
    expect(signalA?.aborted).toBe(false);

    // Context changes to ctxB while pendingA is still in flight.
    const pendingB = deferred<PixelBuffer | null>();
    let signalB = null as AbortSignal | null;
    (context.drawImage as ReturnType<typeof vi.fn>).mockClear();
    preview.draw(context, 'pos-1', (signal) => {
      signalB = signal;
      return pendingB.promise;
    }, 60, 60, 20, ctxB);

    // Stale swatch is NOT drawn, and old read is aborted.
    expect(signalA?.aborted).toBe(true);
    expect(signalB?.aborted).toBe(false);
    expect(context.drawImage).not.toHaveBeenCalled();

    // Late resolution of pendingA is dropped completely.
    pendingA.resolve(makePixels(4, 4, 77));
    await Promise.resolve();
    await Promise.resolve();
    expect(uploadedBytes).toEqual([10]);
    expect(preview.consumeDirty()).toBe(false);

    // Resolution of pendingB uploads fresh swatch and marks dirty.
    pendingB.resolve(makePixels(4, 4, 211));
    await Promise.resolve();
    await Promise.resolve();
    expect(uploadedBytes).toEqual([10, 211]);
    expect(preview.consumeDirty()).toBe(true);

    preview.draw(context, 'pos-1', () => makePixels(4, 4, 211), 60, 60, 20, ctxB);
    expect(context.drawImage).toHaveBeenCalledTimes(1);
  });

  it('aborts pending reads on cancelPending (preserving valid swatch) and reset (clearing swatch)', async () => {
    const putImageData = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });

    const context = createDrawContext();
    const preview = new CloneCursorPreview();
    const ctx = 'doc:1:layer:false';

    preview.draw(context, 'pos-0', () => makePixels(4, 4, 55), 20, 20, 16, ctx);
    expect(putImageData).toHaveBeenCalledTimes(1);

    const pending = deferred<PixelBuffer | null>();
    let capturedSignal = null as AbortSignal | null;
    preview.draw(context, 'pos-1', (signal) => {
      capturedSignal = signal;
      return pending.promise;
    }, 30, 30, 16, ctx);

    preview.cancelPending();
    expect(capturedSignal?.aborted).toBe(true);
    pending.resolve(makePixels(4, 4, 88));
    await Promise.resolve();
    await Promise.resolve();
    expect(putImageData).toHaveBeenCalledTimes(1);
    expect(preview.consumeDirty()).toBe(false);

    // Valid completed swatch is still preserved for pos-0.
    (context.drawImage as ReturnType<typeof vi.fn>).mockClear();
    preview.draw(context, 'pos-0', () => makePixels(4, 4, 55), 20, 20, 16, ctx);
    expect(context.drawImage).toHaveBeenCalledTimes(1);

    // reset() clears displayed swatch as well.
    preview.reset();
    (context.drawImage as ReturnType<typeof vi.fn>).mockClear();
    const pendingAfterReset = deferred<PixelBuffer | null>();
    preview.draw(context, 'pos-2', () => pendingAfterReset.promise, 20, 20, 16, ctx);
    expect(context.drawImage).not.toHaveBeenCalled();
  });
});
