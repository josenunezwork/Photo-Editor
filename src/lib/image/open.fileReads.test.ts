import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { ResourceManager } from '@/engine/ResourceManager';
import { decodeImageSurface } from './decodeImageSurface';
import type { ImageDecodeRequest } from './decodeWorkerClient';
import { decodeToDocument, openImageFile } from './open';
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
});
