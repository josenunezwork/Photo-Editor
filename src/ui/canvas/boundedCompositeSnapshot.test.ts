import { describe, expect, it, vi } from 'vitest';

import { encodeBoundedCompositeSnapshot } from './boundedCompositeSnapshot';

interface Pixels {
  height: number;
  width: number;
}

function blobOfSize(size: number): Blob {
  return new Blob([new Uint8Array(size)], { type: 'image/png' });
}

type PoisonedThen = (this: object, resolve: (value: unknown) => void) => unknown;

async function withPoisonedObjectThen<T>(then: PoisonedThen, work: () => Promise<T>): Promise<T> {
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
  Object.defineProperty(Object.prototype, 'then', { configurable: true, value: then, writable: true });
  try {
    return await work();
  } finally {
    if (previous) Object.defineProperty(Object.prototype, 'then', previous);
    else delete (Object.prototype as { then?: unknown }).then;
  }
}

describe('encodeBoundedCompositeSnapshot', () => {
  it('reads composite pixels once then picks a smaller candidate without Base64 encoding rejected blobs', async () => {
    const pixels: Pixels = { width: 1000, height: 500 };
    const preparedSource = { label: 'prepared once' };
    const readPixels = vi.fn(() => pixels);
    const prepareSource = vi.fn((_pixels: Pixels) => preparedSource);
    const encode = vi.fn(async (_source: typeof preparedSource, scale: number) => (
      scale === 1 ? blobOfSize(101) : blobOfSize(99)
    ));
    const toDataUrl = vi.fn(async () => 'data:image/png;base64,accepted');

    const result = await encodeBoundedCompositeSnapshot({
      encode,
      includeDataUrl: true,
      isCurrent: () => true,
      maxBytes: 100,
      maxEdge: 1000,
      minEdge: 100,
      readPixels,
      prepareSource,
      toDataUrl,
    });

    expect(readPixels).toHaveBeenCalledTimes(1);
    expect(prepareSource).toHaveBeenCalledTimes(1);
    expect(encode).toHaveBeenCalledTimes(2);
    expect(encode.mock.calls.map(([source]) => source)).toEqual([preparedSource, preparedSource]);
    expect(encode.mock.calls.map(([, scale]) => scale)).toEqual([1, 0.75]);
    expect(toDataUrl).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ width: 750, height: 375, dataUrl: 'data:image/png;base64,accepted' });
  });

  it('returns null at the minimum edge without converting an oversized blob to Base64', async () => {
    const toDataUrl = vi.fn(async () => 'unexpected');

    const result = await encodeBoundedCompositeSnapshot({
      encode: async () => blobOfSize(101),
      includeDataUrl: true,
      isCurrent: () => true,
      maxBytes: 100,
      maxEdge: 100,
      minEdge: 100,
      readPixels: () => ({ width: 100, height: 50 }),
      prepareSource: (pixels) => pixels,
      toDataUrl,
    });

    expect(result).toBeNull();
    expect(toDataUrl).not.toHaveBeenCalled();
  });

  it('rejects a capture when its document fence changes after candidate encoding', async () => {
    let current = true;
    const result = await encodeBoundedCompositeSnapshot({
      encode: async () => {
        current = false;
        return blobOfSize(10);
      },
      includeDataUrl: true,
      isCurrent: () => current,
      maxBytes: 100,
      maxEdge: 100,
      minEdge: 50,
      readPixels: () => ({ width: 100, height: 50 }),
      prepareSource: (pixels) => pixels,
      toDataUrl: async () => 'unexpected',
    });

    expect(result).toBeNull();
  });

  it('checks the document fence again after converting the accepted blob to a data URL', async () => {
    let current = true;
    const result = await encodeBoundedCompositeSnapshot({
      encode: async () => blobOfSize(10),
      includeDataUrl: true,
      isCurrent: () => current,
      maxBytes: 100,
      maxEdge: 100,
      minEdge: 50,
      readPixels: () => ({ width: 100, height: 50 }),
      prepareSource: (pixels) => pixels,
      toDataUrl: async () => {
        current = false;
        return 'data:image/png;base64,stale';
      },
    });

    expect(result).toBeNull();
  });

  it('does not upscale a smaller source and omits the data URL when requested', async () => {
    const toDataUrl = vi.fn(async () => 'unexpected');
    const result = await encodeBoundedCompositeSnapshot({
      encode: async () => blobOfSize(10),
      includeDataUrl: false,
      isCurrent: () => true,
      maxBytes: 100,
      maxEdge: 1000,
      minEdge: 100,
      readPixels: () => ({ width: 80, height: 40 }),
      prepareSource: (pixels) => pixels,
      toDataUrl,
    });

    expect(result).toMatchObject({ width: 80, height: 40, sourceWidth: 80, sourceHeight: 40, dataUrl: '' });
    expect(toDataUrl).not.toHaveBeenCalled();
  });

  it('encodes a GPU-bounded source exactly once rather than requiring a full document-sized CPU buffer', async () => {
    // CanvasView supplies this shape from captureCompositeSample for a
    // 16,384px document with maxEdge 768. The encoder must retain that bounded
    // source and never trigger another readback while reducing the PNG.
    const pixels: Pixels = { width: 768, height: 768 };
    const readPixels = vi.fn(() => pixels);
    const prepareSource = vi.fn((source: Pixels) => source);
    const result = await encodeBoundedCompositeSnapshot({
      encode: async () => blobOfSize(10),
      includeDataUrl: false,
      isCurrent: () => true,
      maxBytes: 1024 * 1024,
      maxEdge: 768,
      minEdge: 128,
      readPixels,
      prepareSource,
      toDataUrl: async () => 'unexpected',
    });

    expect(result).toMatchObject({ sourceWidth: 768, sourceHeight: 768, width: 768, height: 768 });
    expect(result?.sourceWidth! * result?.sourceHeight!).toBeLessThanOrEqual(768 * 768);
    expect(readPixels).toHaveBeenCalledTimes(1);
    expect(prepareSource).toHaveBeenCalledOnce();
  });

  it.each([
    ['maxBytes', { maxBytes: Number.NaN }],
    ['maxBytes', { maxBytes: Number.POSITIVE_INFINITY }],
    ['maxBytes', { maxBytes: 0 }],
    ['maxEdge', { maxEdge: Number.NaN }],
    ['maxEdge', { maxEdge: Number.NEGATIVE_INFINITY }],
    ['maxEdge', { maxEdge: 0 }],
    ['minEdge', { minEdge: Number.NaN }],
    ['minEdge', { minEdge: Number.POSITIVE_INFINITY }],
    ['minEdge', { minEdge: -1 }],
  ] as const)(
    'fails closed before readback for malformed %s limits',
    async (_field, invalidOptions) => {
      const readPixels = vi.fn(() => ({ width: 100, height: 50 }));
      const result = await encodeBoundedCompositeSnapshot({
        encode: async () => blobOfSize(10),
        includeDataUrl: false,
        isCurrent: () => true,
        maxBytes: 100,
        maxEdge: 100,
        minEdge: 50,
        ...invalidOptions,
        readPixels,
        prepareSource: (pixels) => pixels,
        toDataUrl: async () => 'unexpected',
      });

      expect(result).toBeNull();
      expect(readPixels).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['substituting', function substitutingThen(_resolve: (value: unknown) => void) { return { hijacked: true }; }],
    ['hanging', function hangingThen() { return new Promise(() => undefined); }],
    ['throwing', function throwingThen() { throw new Error('poisoned then'); }],
  ] as const)('does not invoke an inherited %s then while returning the exact preview record', async (_label, poisonedThen) => {
    let thenCalls = 0;
    const blob = blobOfSize(10);
    // Resolve the callback promise before poisoning Object.prototype so this
    // test isolates the async *result* boundary under test.
    const encoded = Promise.resolve(blob);
    const result = await withPoisonedObjectThen(function trackedThen(this: object, resolve: (value: unknown) => void) {
      thenCalls += 1;
      return (poisonedThen as PoisonedThen).call(this, resolve);
    }, async () => encodeBoundedCompositeSnapshot({
      encode: () => encoded,
      includeDataUrl: true,
      isCurrent: () => true,
      maxBytes: 100,
      maxEdge: 100,
      minEdge: 50,
      readPixels: () => ({ width: 100, height: 50 }),
      prepareSource: (pixels) => pixels,
      toDataUrl: async () => 'data:image/png;base64,original',
    }));

    expect(thenCalls).toBe(0);
    expect(Object.getPrototypeOf(result)).toBeNull();
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).toMatchObject({ blob, dataUrl: 'data:image/png;base64,original', width: 100, height: 50, sourceWidth: 100, sourceHeight: 50 });
  });

  it('restores Object.prototype.then when the capture fails', async () => {
    await expect(withPoisonedObjectThen(() => undefined, async () => encodeBoundedCompositeSnapshot({
      encode: async () => { throw new Error('encode failed'); },
      includeDataUrl: false,
      isCurrent: () => true,
      maxBytes: 100,
      maxEdge: 100,
      minEdge: 50,
      readPixels: () => ({ width: 100, height: 50 }),
      prepareSource: (pixels) => pixels,
      toDataUrl: async () => 'unexpected',
    }))).rejects.toThrow('encode failed');

    expect(Object.prototype).not.toHaveProperty('then');
  });
});
