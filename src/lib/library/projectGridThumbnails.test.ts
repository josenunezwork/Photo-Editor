import { afterEach, describe, expect, it, vi } from 'vitest';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import * as projectDocuments from './projectDocuments';
import * as thumbnailWorkerClient from './projectThumbnailWorkerClient';
import { clearProjectThumbnailCacheForTests } from './projectThumbnailCache';
import { gridThumbnailEdge, projectPhotoPreviewFile, renderSharpGridThumbnail, queueGridThumbnail, MAX_ACTIVE_GRID_THUMBNAILS, pendingGridThumbnailCount } from './projectGridThumbnails';
import type { LibraryDocumentRef } from './types';
const photo: LibraryDocumentRef = { id: 'a', title: 'Portrait', addedAt: 1, width: 4000, height: 6000, layerCount: 1, thumbnail: null,
  source: { kind: 'placeholder', reason: 'remote-pending' } };
afterEach(async () => {
  if (vi.isFakeTimers()) await vi.runOnlyPendingTimersAsync();
  vi.useRealTimers();
  installPlatformHost(webPlatformHost);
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
  it('counts rendering and queued thumbnails for test tooling, down to 0 when all settle', async () => {
    const releases: Array<() => void> = [];
    expect(pendingGridThumbnailCount()).toBe(0);
    const jobs = Array.from({ length: 3 }, () => queueGridThumbnail(() => new Promise<void>(resolve => releases.push(resolve))));
    expect(pendingGridThumbnailCount()).toBe(3);
    await vi.waitFor(() => expect(releases).toHaveLength(MAX_ACTIVE_GRID_THUMBNAILS));
    releases.shift()!();
    await vi.waitFor(() => expect(pendingGridThumbnailCount()).toBe(2));
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    for (const release of releases.splice(0)) release();
    await Promise.all(jobs);
    expect(pendingGridThumbnailCount()).toBe(0);
  });
  it('yields before rendering, caps active decodes, and releases slots after rejection', async () => {
    const releases: Array<() => void> = [];
    let active = 0;
    let peak = 0;
    const work = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>(resolve => releases.push(resolve));
      active -= 1;
    });
    const jobs = Array.from({ length: 5 }, () => queueGridThumbnail(work));
    expect(work).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(releases).toHaveLength(MAX_ACTIVE_GRID_THUMBNAILS));
    expect(work).toHaveBeenCalledTimes(2);
    releases.splice(0).forEach(release => release());
    await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(4));
    releases.splice(0).forEach(release => release());
    await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(5));
    releases.splice(0).forEach(release => release());
    await Promise.all(jobs);
    expect(peak).toBe(MAX_ACTIVE_GRID_THUMBNAILS);
    await expect(queueGridThumbnail(async () => { throw new Error('decode'); })).rejects.toThrow('decode');
    await expect(queueGridThumbnail(async () => 'next')).resolves.toBe('next');
  });
  it('decodes snapshot resources in a worker and reuses its sharp result without a second worker', async () => {
    vi.useFakeTimers();
    const fitted = vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite');
    const result = { displayUrl: 'data:image/webp;base64,AA==', durableUrl: 'data:image/webp;base64,AA==', renderedEdge: 480 };
    const terminate = vi.fn();
    const postMessage = vi.fn(function(this: { onmessage: (event: unknown) => void }) { this.onmessage({ data: result }); });
    const worker = vi.fn(function() { return { postMessage, terminate }; });
    vi.stubGlobal('Worker', worker);
    vi.stubGlobal('OffscreenCanvas', vi.fn());
    const ref = { ...photo, source: { kind: 'snapshot' as const, tileDocumentId: 'local-24mp' } };
    expect(await renderSharpGridThumbnail(ref, 480)).toEqual(result);
    expect(postMessage).toHaveBeenCalledWith({ source: { kind: 'snapshot', tileDocumentId: 'local-24mp' }, edge: 480 });
    expect(fitted).not.toHaveBeenCalled();
    expect(terminate).not.toHaveBeenCalled();
    expect((await renderSharpGridThumbnail(ref, 360))?.displayUrl).toBe(result.displayUrl);
    expect(worker).toHaveBeenCalledOnce();
    await renderSharpGridThumbnail({ ...ref, source: { kind: 'snapshot', tileDocumentId: 'next-local' } }, 480);
    expect(worker).toHaveBeenCalledOnce();
    expect(postMessage).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(750);
    expect(terminate).toHaveBeenCalledOnce();
  });
  it('keeps a failed worker from falling back to a blocking full-photo decode', async () => {
    const fitted = vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite');
    const terminate = vi.fn();
    const preventDefault = vi.fn();
    vi.stubGlobal('Worker', vi.fn(function() {
      return { terminate, postMessage(this: { onerror: (event: unknown) => void }) { this.onerror({ preventDefault }); } };
    }));
    vi.stubGlobal('OffscreenCanvas', vi.fn());
    expect(await renderSharpGridThumbnail({ ...photo, source: { kind: 'snapshot', tileDocumentId: 'unavailable' } }, 480)).toBeNull();
    expect(fitted).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
  });
  it('never decodes a full snapshot on the UI thread when workers are unavailable', async () => {
    const fitted = vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite');
    vi.stubGlobal('Worker', undefined);
    expect(await renderSharpGridThumbnail({ ...photo, source: { kind: 'snapshot', tileDocumentId: 'local' } }, 480)).toBeNull();
    expect(fitted).not.toHaveBeenCalled();
  });
  it('posts linked TIFF, HEIC, PSD, ORA and GIMPshop files straight to the worker without main-thread PNG round-trips', async () => {
    const bulkIngest = await import('./bulkIngest');
    const previewSpy = vi.spyOn(bulkIngest, 'localProjectFilePreview');
    const result = { displayUrl: 'data:image/webp;base64,AA==', durableUrl: 'data:image/webp;base64,AA==', renderedEdge: 480 };
    const posted: unknown[] = [];
    vi.stubGlobal('Worker', vi.fn(function() {
      return {
        terminate: vi.fn(),
        postMessage(this: { onmessage: (event: unknown) => void }, msg: unknown) {
          posted.push(msg);
          this.onmessage({ data: result });
        },
      };
    }));
    vi.stubGlobal('OffscreenCanvas', vi.fn());
    const cases = [
      new File([new Uint8Array([0x49, 0x49, 0x2a, 0x00])], 'scan.tif', { type: 'image/tiff' }),
      new File([new Uint8Array(16)], 'photo.heic', { type: 'image/heic' }),
      new File([new Uint8Array(16)], 'layered.psd', { type: 'image/vnd.adobe.photoshop' }),
      new File([new Uint8Array(16)], 'stack.ora', { type: 'application/octet-stream' }),
      new File([new Uint8Array(16)], 'doc.gimpshop', { type: 'application/x-gimpshop' }),
    ];
    for (const file of cases) {
      const handle = {
        kind: 'file',
        name: file.name,
        queryPermission: vi.fn(async () => 'granted' as const),
        requestPermission: vi.fn(),
        getFile: vi.fn(async () => file),
      } as unknown as FileSystemFileHandle;
      // Old-shape v1 LibraryDocumentRef (only required fields, no IMP7+ optional fields).
      const oldShapeRef: LibraryDocumentRef = {
        id: file.name,
        title: file.name,
        width: 4000,
        height: 6000,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1,
        source: { kind: 'handle', handle },
      };
      expect(await renderSharpGridThumbnail(oldShapeRef, 480)).toEqual(result);
    }
    expect(previewSpy).not.toHaveBeenCalled();
    expect(posted).toHaveLength(cases.length);
    for (let index = 0; index < cases.length; index += 1) {
      expect(posted[index]).toEqual({
        source: { kind: 'file', file: cases[index], width: 4000, height: 6000 },
        edge: 480,
      });
    }
  });
  it('enforces query-only permission and surfaces missing-file rejections on renderSharpGridThumbnail', async () => {
    const worker = vi.fn();
    vi.stubGlobal('Worker', worker);
    vi.stubGlobal('OffscreenCanvas', vi.fn());
    const ungranted = {
      queryPermission: vi.fn(async () => 'prompt' as const),
      requestPermission: vi.fn(),
      getFile: vi.fn(),
    } as unknown as FileSystemFileHandle;
    expect(await renderSharpGridThumbnail({ ...photo, source: { kind: 'handle', handle: ungranted } }, 480)).toBeNull();
    expect(ungranted.requestPermission).not.toHaveBeenCalled();
    expect(ungranted.getFile).not.toHaveBeenCalled();
    expect(worker).not.toHaveBeenCalled();

    const missingError = new DOMException('gone', 'NotFoundError');
    const missing = {
      queryPermission: vi.fn(async () => 'granted' as const),
      requestPermission: vi.fn(),
      getFile: vi.fn(async () => { throw missingError; }),
    } as unknown as FileSystemFileHandle;
    await expect(renderSharpGridThumbnail({ ...photo, source: { kind: 'handle', handle: missing } }, 480)).rejects.toBe(missingError);
    expect(worker).not.toHaveBeenCalled();
  });
  it('reads desktop folder-linked refs for Quick Look previews and sharp grid thumbnails', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const read = vi.fn(async () => ({ ok: true as const, value: bytes }));
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read,
        grants: async () => ({ ok: true as const, value: [{ id: 'grant-1', name: 'Shoot' }] }),
      } as unknown as PlatformFoldersSection,
    });
    const folderRef: LibraryDocumentRef = {
      ...photo,
      id: 'folder-1',
      title: 'shelf.jpg',
      source: { kind: 'folder', grantId: 'grant-1', path: 'day1/shelf.jpg' },
    };

    const preview = await projectPhotoPreviewFile(folderRef);
    expect(preview?.name).toBe('shelf.jpg');
    expect(preview?.type).toBe('image/jpeg');
    expect(read).toHaveBeenCalledTimes(1);

    const result = { displayUrl: 'data:image/webp;base64,AA==', durableUrl: 'data:image/webp;base64,AA==', renderedEdge: 480 };
    const workerSpy = vi.spyOn(thumbnailWorkerClient, 'renderProjectThumbnailInWorker').mockResolvedValue(result);
    vi.stubGlobal('Worker', vi.fn());
    vi.stubGlobal('OffscreenCanvas', vi.fn());

    expect(await renderSharpGridThumbnail(folderRef, 480)).toEqual(result);
    expect(workerSpy).toHaveBeenCalledTimes(1);
    expect(workerSpy.mock.calls[0]?.[0]).toMatchObject({
      edge: 480,
      source: { kind: 'file', width: 4000, height: 6000 },
    });
    expect(read).toHaveBeenCalledTimes(2);
    // Subsequent call at or below rendered edge is served from cache without re-reading.
    expect((await renderSharpGridThumbnail(folderRef, 360))?.displayUrl).toBe(result.displayUrl);
    expect(workerSpy).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);

    // Replacing the file at identical dimensions updates sourceByteHash and invalidates the cached thumbnail.
    const replacedRef: LibraryDocumentRef = { ...folderRef, sourceByteHash: 'f'.repeat(64) };
    const replacedResult = { displayUrl: 'data:image/webp;base64,AQ==', durableUrl: null, renderedEdge: 480 };
    workerSpy.mockResolvedValueOnce(replacedResult);
    expect(await renderSharpGridThumbnail(replacedRef, 360)).toEqual(replacedResult);
    expect(workerSpy).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(3);
  });
});
