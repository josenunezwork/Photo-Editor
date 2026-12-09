import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderProjectThumbnail } from './projectThumbnailRender';
import { MAX_LIBRARY_THUMBNAIL_BYTES } from './libraryDb';

const fitted = vi.hoisted(() => vi.fn());
vi.mock('./projectDocuments', () => ({ loadProjectDocumentFittedComposite: fitted }));

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

function surfaces(encode: (quality: number) => string) {
  const sizes: number[][] = [];
  const putImageData = vi.fn();
  const drawImage = vi.fn();
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) { sizes.push([width, height]); }
    getContext() { return { putImageData, drawImage }; }
    async convertToBlob({ quality }: { quality: number }) { return new Blob([encode(quality)], { type: 'image/webp' }); }
  });
  return { sizes, putImageData, drawImage };
}

describe('worker thumbnail rendering', () => {
  it('uses the same fitted snapshot pixels and compresses before reducing dimensions', async () => {
    fitted.mockResolvedValue({ pixels: { width: 320, height: 480, data: new Uint8Array(320 * 480 * 4) } });
    const surface = surfaces(quality => quality === 0.9 ? 'x'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES) : 'bounded');
    const result = await renderProjectThumbnail({ source: { kind: 'snapshot', tileDocumentId: 'local' }, edge: 480 });
    // A stored photo is fitted once at the largest grid edge; this one already fits the tile.
    expect(fitted).toHaveBeenCalledWith('local', 1024);
    expect(surface.putImageData).toHaveBeenCalledOnce();
    expect(surface.sizes).toEqual([[320, 480]]);
    expect(result?.renderedEdge).toBe(480);
    expect(result?.displayUrl.length).toBeGreaterThan(MAX_LIBRARY_THUMBNAIL_BYTES);
    expect(result?.durableUrl).toBe('data:image/webp;base64,Ym91bmRlZA==');
  });

  it('never returns an oversized durable derivative even at the smaller fallback', async () => {
    fitted.mockResolvedValue({ pixels: { width: 640, height: 960, data: new Uint8Array(640 * 960 * 4) } });
    const surface = surfaces(() => 'x'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES));
    const result = await renderProjectThumbnail({ source: { kind: 'snapshot', tileDocumentId: 'dense' }, edge: 960 });
    expect(surface.sizes).toEqual([[640, 960], [213, 320]]);
    expect(result?.durableUrl).toBeNull();
  });

  it('decodes linked photo bytes at the fitted size and releases the bitmap', async () => {
    surfaces(() => 'bounded');
    const close = vi.fn();
    const decode = vi.fn(async () => ({ width: 200, height: 300, close }));
    vi.stubGlobal('createImageBitmap', decode);
    const file = new File(['local'], 'photo.jpg');
    const result = await renderProjectThumbnail({ source: { kind: 'file', file, width: 4000, height: 6000 }, edge: 300 });
    expect(decode).toHaveBeenCalledWith(file, { resizeWidth: 200, resizeHeight: 300, resizeQuality: 'high' });
    expect(close).toHaveBeenCalledOnce();
    expect(result?.renderedEdge).toBe(300);
  });
});
