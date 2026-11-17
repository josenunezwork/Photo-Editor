import { afterEach, describe, expect, it, vi } from 'vitest';
import * as projectDocuments from './projectDocuments';
import { clearProjectThumbnailCacheForTests, readCachedProjectThumbnail } from './projectThumbnailCache';
import { gridThumbnailEdge, projectPhotoPreviewFile, renderGridThumbnail, renderSharpGridThumbnail, queueGridThumbnail } from './projectGridThumbnails';
import type { LibraryDocumentRef } from './types';
import { MAX_LIBRARY_THUMBNAIL_BYTES } from './libraryDb';
const photo: LibraryDocumentRef = { id: 'a', title: 'Portrait', addedAt: 1, width: 4000, height: 6000, layerCount: 1, thumbnail: null,
  source: { kind: 'placeholder', reason: 'remote-pending' } };
afterEach(() => {
  clearProjectThumbnailCacheForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('display-aware local project thumbnails', () => {
  it('uses the fitted visible pixels times device ratio and sufficient pixels for a square crop', () => {
    expect(gridThumbnailEdge(144, 104, 2, photo, false)).toBe(208);
    expect(gridThumbnailEdge(144, 104, 2, photo, true)).toBe(432);
    expect(gridThumbnailEdge(220, 160, 3, { width: 6000, height: 4000 }, false)).toBe(660);
  });
  it('never prompts or reads a linked file without an existing grant, and never fetches a placeholder', async () => {
    const getFile = vi.fn(); const requestPermission = vi.fn();
    const linked = { ...photo, source: { kind: 'handle' as const, handle: { queryPermission: vi.fn(async () => 'prompt'), getFile, requestPermission } as unknown as FileSystemFileHandle } };
    expect(await projectPhotoPreviewFile(linked)).toBeNull();
    expect(await projectPhotoPreviewFile(photo)).toBeNull();
    expect(getFile).not.toHaveBeenCalled(); expect(requestPermission).not.toHaveBeenCalled();
  });
  it('compresses at the requested pixel size before giving up under the existing metadata cap', async () => {
    const file = new File(['local'], 'portrait.jpg', { type: 'image/jpeg' });
    const linked = { ...photo, source: { kind: 'handle' as const, handle: { queryPermission: async () => 'granted', getFile: async () => file } as unknown as FileSystemFileHandle } };
    const close = vi.fn();
    const bitmap = { width: 200, height: 300, close };
    const decode = vi.fn(async () => bitmap);
    vi.stubGlobal('createImageBitmap', decode);
    const encode = vi.fn((_format: string, quality: number) => quality === 0.9 ? `data:image/webp;base64,${'A'.repeat(65536)}` : 'data:image/webp;base64,AA==');
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toDataURL: encode }) });
    expect(await renderGridThumbnail(linked, 300)).toBe('data:image/webp;base64,AA==');
    expect(decode).toHaveBeenCalledWith(file, { resizeWidth: 200, resizeHeight: 300, resizeQuality: 'high' });
    expect(encode.mock.calls.map(call => call[1])).toEqual([0.9, 0.8]);
    expect(close).toHaveBeenCalledOnce();
  });
  it('serializes regeneration so a grid never decodes many full photos concurrently', async () => {
    let release!: () => void;
    const order: number[] = [];
    const first = queueGridThumbnail(async () => { order.push(1); await new Promise<void>(resolve => { release = resolve; }); order.push(2); });
    const second = queueGridThumbnail(async () => { order.push(3); });
    await Promise.resolve(); expect(order).toEqual([1]);
    release(); await Promise.all([first, second]); expect(order).toEqual([1, 2, 3]);
  });
  it('streams fitted snapshot composites into the DPR cache without materializing a full-resolution PNG file', async () => {
    const fitted = vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockResolvedValue({
      pixels: { width: 320, height: 480, data: new Uint8Array(320 * 480 * 4) },
      sourceWidth: 4000,
      sourceHeight: 6000,
    });
    const toFile = vi.spyOn(projectDocuments, 'projectDocumentToFile');
    const sharpHighQuality = `data:image/webp;base64,${'A'.repeat(65536)}`;
    const boundedDurable = 'data:image/webp;base64,UklGRg==';
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ putImageData: vi.fn(), drawImage: vi.fn() }),
        toDataURL: (_type: string, quality?: number) => (quality === 0.9 ? sharpHighQuality : boundedDurable),
      }),
    });
    const snapshot: LibraryDocumentRef = { ...photo, source: { kind: 'snapshot', tileDocumentId: 'tile-24mp' } };
    const first = await renderSharpGridThumbnail(snapshot, 480);
    expect(first).toEqual({ displayUrl: sharpHighQuality, durableUrl: boundedDurable, renderedEdge: 480 });
    expect(fitted).toHaveBeenCalledWith('tile-24mp', 480);
    expect(toFile).not.toHaveBeenCalled();
    expect(readCachedProjectThumbnail(snapshot, 480)).toBe(sharpHighQuality);

    // Subsequent call at or below the cached DPR edge hits memory without touching IndexedDB again.
    fitted.mockClear();
    const cachedHit = await renderSharpGridThumbnail(snapshot, 360);
    expect(cachedHit?.displayUrl).toBe(sharpHighQuality);
    expect(fitted).not.toHaveBeenCalled();
  });
  it('never offers a durable derivative over the metadata cap, even after the smaller fallback edge', async () => {
    vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockResolvedValue({
      pixels: { width: 640, height: 960, data: new Uint8Array(640 * 960 * 4) },
      sourceWidth: 4000,
      sourceHeight: 6000,
    });
    const oversized = `data:image/webp;base64,${'A'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES)}`;
    vi.stubGlobal('document', {
      createElement: () => ({ width: 0, height: 0, getContext: () => ({ putImageData: vi.fn(), drawImage: vi.fn() }), toDataURL: () => oversized }),
    });
    const rendered = await renderSharpGridThumbnail({ ...photo, source: { kind: 'snapshot', tileDocumentId: 'tile-dense' } }, 960);
    expect(rendered?.displayUrl).toBe(oversized);
    expect(rendered?.durableUrl).toBeNull();
  });
});
