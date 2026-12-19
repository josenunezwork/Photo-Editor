import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeTiff } from '@/lib/export/tiff';
import type { ResourceManager } from '@/engine/ResourceManager';
import { decodeImageSurface } from './decodeImageSurface';
import type { ImageDecodeRequest } from './decodeWorkerClient';
import * as fastHeaderProbe from './fastHeaderProbe';
import { decodeToDocument, openImageFile, probePlacedImageSourceSize } from './open';
import { decodePngPixels } from './pngDecoder';

vi.mock('./afterImagePaint', () => ({ afterImagePaint: () => Promise.resolve() }));

/**
 * Counts the reads of a photo's file during an open. The worker here is a stand-in that runs the real
 * worker decode in this thread; its messages go through `structuredClone` with the same transfer list a
 * real `postMessage` gets, so a transferred buffer really is detached on the sending side.
 */
class FakeWorker {
  static created = 0;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor() {
    FakeWorker.created += 1;
  }

  postMessage(message: ImageDecodeRequest, transfer: Transferable[] = []): void {
    const { file, ...rest } = message;
    const request = { ...structuredClone(rest, { transfer }), file };
    void decodeImageSurface(request, request.bytes).then(
      (data) => this.onmessage?.({ data }),
      (error: Error) => this.onmessage?.({ data: { error: error.message } }),
    );
  }

  terminate(): void {}
}

class NodeImageData {
  constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
}

class FakeBitmap {
  close = vi.fn();
  constructor(readonly width: number, readonly height: number) {}
}

beforeEach(() => {
  FakeWorker.created = 0;
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('ImageData', NodeImageData);
  vi.stubGlobal('ImageBitmap', FakeBitmap);
  // Only the preview asks the browser to decode (a resized PNG); the full size is the exact PNG decode.
  vi.stubGlobal('createImageBitmap', vi.fn(async (_file: Blob, options: { resizeWidth: number; resizeHeight: number }) => (
    new FakeBitmap(options.resizeWidth, options.resizeHeight)
  )));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function photo(width: number, height: number): { file: File; png: Uint8Array } {
  const data = new Uint8Array(width * height * 4).map((_, index) => (index * 29 + (index >> 7)) % 256);
  const png = encodeRgba8Png({ width, height, data });
  return { file: new File([uint8ArrayToArrayBuffer(png)], 'photo.png', { type: 'image/png' }), png };
}

/** Records every whole-file read and keeps the buffers it handed out. */
function countReads(file: File): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [];
  const read = file.arrayBuffer.bind(file);
  vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
    const buffer = await read();
    buffers.push(buffer);
    return buffer;
  });
  return buffers;
}

describe('file reads while opening a photo', () => {
  it('reads the file once: the worker takes over the bytes this thread read, without a copy', async () => {
    const { file, png } = photo(6, 5);
    const reads = countReads(file);

    const opened = await openImageFile(file, { probe: { file, width: 6, height: 5, source: { width: 6, height: 5 } } });

    // Before: two reads, one here for the colour profile, density and provenance, one in the worker.
    expect(reads).toHaveLength(1);
    // Handed over, not copied: this thread's buffer is detached.
    expect(reads[0]!.byteLength).toBe(0);
    expect(opened.sourceProvenance.original.fingerprint?.algorithm).toBe('sha-256');
    expect(Array.from(opened.pixels!.data)).toEqual(Array.from((await decodePngPixels(png)).data));
  });

  it('decodes a large photo\'s preview and full size in one worker, reading the file twice, not three times', async () => {
    const { file, png } = photo(2_100, 3);
    const reads = countReads(file);
    const resources = { disposeAll: vi.fn(), dispose: vi.fn(), createLayerSourceTexture: vi.fn() } as unknown as ResourceManager;
    const uploadPreview = vi.fn();

    const opened = await decodeToDocument(file, resources, vi.fn(), { progressive: true, uploadPreviewToLayer: uploadPreview });
    const full = await opened.fullResolutionReady;

    expect(uploadPreview).toHaveBeenCalledOnce();
    expect(full).not.toBeNull();
    expect(Array.from((full!.bitmap as unknown as NodeImageData).data)).toEqual(Array.from((await decodePngPixels(png)).data));
    // Before: the preview worker, this thread and a second worker for the full size each read the file.
    expect(reads).toHaveLength(2);
    expect(FakeWorker.created).toBe(1);
  });

  it('shows the exact PNG pixels without a worker by viewing them, not copying them', async () => {
    vi.stubGlobal('Worker', undefined);
    const { file, png } = photo(6, 5);

    const opened = await openImageFile(file, { probe: { file, width: 6, height: 5, source: { width: 6, height: 5 } } });

    // Before: the ImageData held its own full-size copy of the decoded pixels.
    expect((opened.bitmap as unknown as NodeImageData).data.buffer).toBe(opened.pixels!.data.buffer);
    expect(Array.from(opened.pixels!.data)).toEqual(Array.from((await decodePngPixels(png)).data));
  });

  it('still opens, with no fingerprint, when the hash falls back after the hand-over and the file is gone', async () => {
    const { file, png } = photo(6, 5);
    const read = file.arrayBuffer.bind(file);
    vi.spyOn(file, 'arrayBuffer').mockImplementationOnce(read).mockRejectedValue(new Error('file moved'));
    // The digest fails only once the open has handed the buffer to the worker, so the fallback sees it detached.
    vi.spyOn(crypto.subtle, 'digest').mockImplementation((_algorithm, data) => new Promise((_resolve, reject) => {
      const buffer = data as ArrayBuffer;
      const waitForHandOver = (): void => {
        if (buffer.byteLength === 0) reject(new Error('blocked'));
        else setTimeout(waitForHandOver, 0);
      };
      waitForHandOver();
    }));

    const opened = await openImageFile(file, { probe: { file, width: 6, height: 5, source: { width: 6, height: 5 } } });

    expect(opened.sourceProvenance.original.fingerprint).toBeNull();
    expect(Array.from(opened.pixels!.data)).toEqual(Array.from((await decodePngPixels(png)).data));
  });

  /** Builds a decodable Classic TIFF whose pixel strip sits first and whose IFD sits at EOF past 512 KiB. */
  function largeTrailingIfdTiff(width: number, height: number, orientation = 1): File {
    const base = encodeTiff({ width, height, data: new Uint8Array(width * height * 4).fill(180) });
    const view = new DataView(base.buffer, base.byteOffset, base.byteLength);
    const oldIfd = view.getUint32(4, true);
    const entryCount = view.getUint16(oldIfd, true);
    // Keep the original external values and strip bytes at their exact offsets, and point IFD0 at EOF past 600 KiB.
    const newIfd = base.byteLength + 600 * 1024 + (base.byteLength % 2);
    const out = new Uint8Array(newIfd + 2 + (entryCount + 1) * 12 + 4);
    out.set(base, 0);
    const outView = new DataView(out.buffer);
    outView.setUint32(4, newIfd, true);
    outView.setUint16(newIfd, entryCount + 1, true);
    const entries: Array<{ tag: number; bytes: Uint8Array }> = [];
    for (let index = 0; index < entryCount; index += 1) {
      const at = oldIfd + 2 + index * 12;
      entries.push({ tag: view.getUint16(at, true), bytes: base.slice(at, at + 12) });
    }
    const orientationEntry = new Uint8Array(12);
    const oriView = new DataView(orientationEntry.buffer);
    oriView.setUint16(0, 0x0112, true);
    oriView.setUint16(2, 3, true);
    oriView.setUint32(4, 1, true);
    oriView.setUint16(8, orientation, true);
    entries.push({ tag: 0x0112, bytes: orientationEntry });
    entries.sort((left, right) => left.tag - right.tag);
    entries.forEach((entry, index) => out.set(entry.bytes, newIfd + 2 + index * 12));
    return new File([uint8ArrayToArrayBuffer(out)], 'studio.tif', { type: 'image/tiff' });
  }

  it('opens a large trailing-IFD TIFF with a single whole-file read and probes placement without reading the whole file', async () => {
    const file = largeTrailingIfdTiff(6, 4, 6);
    const reads = countReads(file);
    let slicedBytes = 0;
    const originalSlice = file.slice.bind(file);
    vi.spyOn(file, 'slice').mockImplementation((start?: number, end?: number, contentType?: string) => {
      const sub = originalSlice(start, end, contentType);
      slicedBytes += sub.size;
      return sub;
    });

    const probe = await probePlacedImageSourceSize(file, 16_384);
    expect(probe.source).toEqual({ width: 4, height: 6 });
    expect(reads).toHaveLength(0);
    expect(slicedBytes).toBeLessThanOrEqual(512 * 1024);

    const opened = await openImageFile(file);
    expect(opened.width).toBe(4);
    expect(opened.height).toBe(6);
    expect(opened.originalWidth).toBe(4);
    expect(opened.originalHeight).toBe(6);
    // Before: openImageFile read the entire TIFF twice concurrently (once in probeImageDimensions, once in openImageFileInternal).
    expect(reads).toHaveLength(1);

    const placed = await openImageFile(file, {}, 'place');
    expect(placed.width).toBe(4);
    expect(placed.height).toBe(6);
    expect(reads).toHaveLength(2);
  });

  it('still reads a TIFF only once when the fast header probe returns null', async () => {
    const tiff = encodeTiff({ width: 5, height: 3, data: new Uint8Array(5 * 3 * 4).fill(90) });
    const file = new File([uint8ArrayToArrayBuffer(tiff)], 'fallback.tif', { type: 'image/tiff' });
    const reads = countReads(file);
    vi.spyOn(fastHeaderProbe, 'probeImageDimensionsFast').mockResolvedValue(null);

    const opened = await openImageFile(file);
    expect(opened.width).toBe(5);
    expect(opened.height).toBe(3);
    expect(reads).toHaveLength(1);
  });
});
