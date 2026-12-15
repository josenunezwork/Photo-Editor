import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { afterImagePaint } from './afterImagePaint';
import { decodeImageInWorker } from './decodeWorkerClient';
import { decodeToDocument } from './open';
import type { ResourceManager } from '@/engine/ResourceManager';

vi.mock('./decodeWorkerClient', () => {
  const decodeImageInWorker = vi.fn();
  // The preview and the full-size decode share one session; both go through the same recorded decoder here.
  return {
    decodeImageInWorker,
    createImageDecodeSession: () => ({ decode: (request: unknown) => decodeImageInWorker(request), dispose: vi.fn() }),
  };
});
vi.mock('./afterImagePaint', () => ({ afterImagePaint: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());

function encodedHeader(kind: 'jpeg' | 'png'): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(45);
  const view = new DataView(bytes.buffer);
  if (kind === 'jpeg') {
    bytes.set([0xff, 0xd8, 0xff, 0xc0, 0, 9, 8]);
    view.setUint16(7, 6000); view.setUint16(9, 8000);
    bytes.set([0xff, 0xda], 13);
  } else {
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    view.setUint32(16, 8000); view.setUint32(20, 6000);
    bytes.set([8, 6, 0, 0, 0], 24);
    bytes.set([73, 68, 65, 84], 37);
  }
  return bytes;
}

describe('progressive import format parity', () => {
  it.each(['jpeg', 'png'] as const)('decodes full-size %s while the preview paints and waits to upgrade', async (kind) => {
    vi.mocked(decodeImageInWorker).mockReset();
    let finishPaint!: () => void;
    const paint = new Promise<void>((resolve) => { finishPaint = resolve; });
    vi.mocked(afterImagePaint).mockReturnValue(paint);
    vi.stubGlobal('createImageBitmap', vi.fn());
    class Bitmap {
      close = vi.fn();
      constructor(readonly width: number, readonly height: number) {}
    }
    vi.stubGlobal('ImageBitmap', Bitmap);
    const preview = new Bitmap(2048, 1536) as unknown as ImageBitmap;
    const full = new Bitmap(8000, 6000) as unknown as ImageBitmap;
    vi.mocked(decodeImageInWorker).mockResolvedValueOnce({ bitmap: preview }).mockResolvedValueOnce({ bitmap: full });
    const createLayerSourceTexture = vi.fn();
    const resources = { disposeAll: vi.fn(), dispose: vi.fn(), createLayerSourceTexture } as unknown as ResourceManager;
    const upload = vi.fn();
    const uploadPreview = vi.fn();
    const file = new File([encodedHeader(kind)], `photo.${kind}`, { type: `image/${kind}` });
    const opened = await decodeToDocument(file, resources, upload, { progressive: true, uploadPreviewToLayer: uploadPreview });
    expect(opened.document).toMatchObject({ width: 8000, height: 6000 });
    expect(createLayerSourceTexture).not.toHaveBeenCalled();
    expect(uploadPreview).toHaveBeenCalledWith(opened.document.layers[0]!.id, preview, 8000, 6000);
    expect(upload).not.toHaveBeenCalled();
    expect(preview.close).toHaveBeenCalledOnce();
    expect(decodeImageInWorker).toHaveBeenNthCalledWith(2, expect.objectContaining({ file, width: 8000, height: 6000, preview: false }));
    expect(await Promise.race([
      opened.fullResolutionReady,
      new Promise(resolve => setTimeout(() => resolve('waiting for paint'), 0)),
    ])).toBe('waiting for paint');
    finishPaint();
    expect((await opened.fullResolutionReady)?.bitmap).toBe(full);
  });

  it('opens a HEIC photo that carries a .jpg name instead of handing its bytes to the JPEG preview path', async () => {
    vi.mocked(decodeImageInWorker).mockReset().mockResolvedValue(null);
    vi.stubGlobal('createImageBitmap', vi.fn());
    vi.stubGlobal('ImageData', class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    });
    // Still a working constructor: the HEIC decoder's loader builds its binary's URL with it.
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() }));
    // A browser cannot decode HEIC through <img>.
    vi.stubGlobal('Image', class {
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onerror?.()); }
    });
    const heic = readFileSync(resolve(import.meta.dirname, '../../../tests/fixtures/formats/heic.heic'));
    const file = new File([new Uint8Array(heic)], 'IMG_0001.jpg', { type: 'image/jpeg' });
    const resources = { disposeAll: vi.fn(), dispose: vi.fn(), createLayerSourceTexture: vi.fn() } as unknown as ResourceManager;
    const upload = vi.fn();
    const opened = await decodeToDocument(file, resources, upload, { progressive: true, uploadPreviewToLayer: vi.fn() });
    expect(opened.document).toMatchObject({ name: 'IMG_0001', width: 64, height: 48 });
    expect(upload).toHaveBeenCalledOnce();
  });

  it('closes the decoded preview when the file can no longer be read', async () => {
    vi.mocked(decodeImageInWorker).mockReset();
    vi.stubGlobal('createImageBitmap', vi.fn());
    class Bitmap { close = vi.fn(); }
    vi.stubGlobal('ImageBitmap', Bitmap);
    const preview = new Bitmap();
    vi.mocked(decodeImageInWorker).mockResolvedValueOnce({ bitmap: preview as unknown as ImageBitmap });
    const file = new File([encodedHeader('jpeg')], 'photo.jpeg', { type: 'image/jpeg' });
    file.arrayBuffer = () => Promise.reject(new DOMException('The file changed on disk.', 'NotReadableError'));
    const resources = { disposeAll: vi.fn(), dispose: vi.fn(), createLayerSourceTexture: vi.fn() } as unknown as ResourceManager;
    await expect(decodeToDocument(file, resources, vi.fn(), { progressive: true, uploadPreviewToLayer: vi.fn() }))
      .rejects.toThrow('The file changed on disk.');
    expect(preview.close).toHaveBeenCalledOnce();
    expect(resources.disposeAll).not.toHaveBeenCalled();
  });
});
