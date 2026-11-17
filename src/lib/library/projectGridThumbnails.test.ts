import { afterEach, describe, expect, it, vi } from 'vitest';
import { gridThumbnailEdge, projectPhotoPreviewFile, renderGridThumbnail, queueGridThumbnail } from './projectGridThumbnails';
import type { LibraryDocumentRef } from './types';
const photo: LibraryDocumentRef = { id: 'a', title: 'Portrait', addedAt: 1, width: 4000, height: 6000, layerCount: 1, thumbnail: null,
  source: { kind: 'placeholder', reason: 'remote-pending' } };
afterEach(() => vi.unstubAllGlobals());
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
});
