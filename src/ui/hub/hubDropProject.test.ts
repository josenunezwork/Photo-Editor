import { describe, expect, it, vi } from 'vitest';

import {
  DROP_PROJECT_MIN_PHOTOS,
  dropFolderScanOptions,
  dropProjectName,
  hubDropRoutesToProject,
  isDropProjectPhotoName,
  reserveDropProjectName,
  requestDropProject,
  subscribeDropProjectRequest,
  takeDropProjectRequest,
  type DropProjectRequest,
} from './hubDropProject';
import { canPreviewDroppedPhoto, createDropPreviews } from './hubDropPreviews';

describe('hub drop routing', () => {
  it('uses project folder scan limits only for drops on the open hub', () => {
    expect(dropFolderScanOptions(true)).toEqual({ maxDepth: 6, maxFiles: 5_000 });
    expect(dropFolderScanOptions(false)).toEqual({ maxDepth: 2, maxFiles: 200 });
  });

  it('sends two or more photos dropped on the open hub to a new project', () => {
    expect(DROP_PROJECT_MIN_PHOTOS).toBe(2);
    expect(hubDropRoutesToProject(true, ['a.jpg', 'b.JPEG', 'c.png', 'd.webp', 'e.jpg'])).toBe(true);
    expect(hubDropRoutesToProject(true, ['a.jpg', 'b.png'])).toBe(true);
    expect(hubDropRoutesToProject(true, ['a.jpg', 'b.tif'])).toBe(true);
    expect(hubDropRoutesToProject(true, ['a.tiff', 'b.tiff'])).toBe(true);
    expect(hubDropRoutesToProject(true, ['a.jpg', 'b.avif', 'c.jpe'])).toBe(true);
    expect(hubDropRoutesToProject(true, ['a.gif', 'b.bmp'])).toBe(true);
  });

  it('keeps one photo, a closed hub and layered documents on the editor path', () => {
    expect(hubDropRoutesToProject(true, ['only.jpg'])).toBe(false);
    expect(hubDropRoutesToProject(false, ['a.jpg', 'b.jpg', 'c.jpg'])).toBe(false);
    expect(hubDropRoutesToProject(true, ['a.jpg', 'layers.psd'])).toBe(false);
    expect(hubDropRoutesToProject(true, ['a.jpg', 'saved.gimpshop'])).toBe(false);
    expect(hubDropRoutesToProject(true, ['a.jpg', 'painting.ora'])).toBe(false);
    expect(hubDropRoutesToProject(true, [])).toBe(false);
  });

  it('reads photos by extension regardless of case', () => {
    expect(isDropProjectPhotoName('IMG_0001.JPG')).toBe(true);
    expect(isDropProjectPhotoName('scan.Webp')).toBe(true);
    expect(isDropProjectPhotoName('IMG_0002.HEIC')).toBe(true);
    expect(isDropProjectPhotoName('notes.txt')).toBe(false);
    expect(isDropProjectPhotoName('jpg')).toBe(false);
  });
});

describe('dropped project name', () => {
  const now = new Date(2026, 10, 17, 13, 52);

  it('uses the folder name when exactly one folder was dropped', () => {
    expect(dropProjectName({ folderName: '  Spring catalogue ', now, existingNames: [], locale: 'en-US' })).toBe('Spring catalogue');
  });

  it('falls back to the date for loose photos or a blank folder name', () => {
    expect(dropProjectName({ folderName: null, now, existingNames: [], locale: 'en-US' })).toBe('November 17, 2026');
    expect(dropProjectName({ folderName: '   ', now, existingNames: [], locale: 'en-GB' })).toBe('17 November 2026');
  });

  it('takes the next free suffix when the name is already used', () => {
    expect(dropProjectName({ now, existingNames: ['November 17, 2026'], locale: 'en-US' })).toBe('November 17, 2026 (2)');
    expect(dropProjectName({ folderName: 'Shoot', now, existingNames: ['Shoot', 'Shoot (2)'], locale: 'en-US' })).toBe('Shoot (3)');
  });

  it('holds a chosen name until its project is saved, so an overlapping drop picks another', () => {
    const first = reserveDropProjectName({ folderName: 'Shoot', now, existingNames: [], locale: 'en-US' });
    const second = reserveDropProjectName({ folderName: 'Shoot', now, existingNames: [], locale: 'en-US' });
    expect(first.name).toBe('Shoot');
    expect(second.name).toBe('Shoot (2)');
    first.release();
    first.release();
    const third = reserveDropProjectName({ folderName: 'Shoot', now, existingNames: [], locale: 'en-US' });
    expect(third.name).toBe('Shoot');
    second.release();
    third.release();
    const fourth = reserveDropProjectName({ folderName: 'Shoot', now, existingNames: [], locale: 'en-US' });
    expect(fourth.name).toBe('Shoot');
    fourth.release();
  });
});

describe('drop project request hand-off', () => {
  function request(name: string): DropProjectRequest {
    return { files: [new File(['x'], name)], handles: [null], folderName: null, openInTabs: vi.fn() };
  }

  it('holds every request in arrival order and notifies on enqueue and dequeue', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeDropProjectRequest(listener);
    requestDropProject(request('first.jpg'));
    requestDropProject(request('second.jpg'));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(takeDropProjectRequest()?.files[0]?.name).toBe('first.jpg');
    expect(takeDropProjectRequest()?.files[0]?.name).toBe('second.jpg');
    expect(takeDropProjectRequest()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
    requestDropProject(request('third.jpg'));
    expect(listener).toHaveBeenCalledTimes(4);
    expect(takeDropProjectRequest()?.files[0]?.name).toBe('third.jpg');
  });
});

describe('drop requests that match an existing project', () => {
  const photo = (name: string, key = name) => ({
    kind: 'file', name, key, isSameEntry: async (o: { key?: string }) => o.key === key,
  }) as unknown as FileSystemFileHandle;
  const request = (handles: FileSystemFileHandle[], onAlreadyInProject?: DropProjectRequest['onAlreadyInProject']): DropProjectRequest => ({
    files: handles.map((h) => new File(['x'], h.name)), handles, folderName: 'f', openInTabs: vi.fn(), onAlreadyInProject,
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('creates no pending request for a matched drop, queues unmatched ones in arrival order', async () => {
    const { useLibraryStore } = await import('@/state/libraryStore');
    const stored = [photo('a.jpg'), photo('b.jpg')];
    useLibraryStore.setState({
      projects: [{
        id: 'p1', name: 'Shop', createdAt: 1, updatedAt: 1,
        documents: stored.map((h, i) => ({ id: String(i), title: h.name, width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle: h } })),
      }] as never,
    });
    while (takeDropProjectRequest()) { /* drain */ }
    const matched = vi.fn();
    const first = request([photo('x.jpg'), photo('y.jpg')], vi.fn());
    const second = request([photo('a.jpg'), photo('b.jpg')], matched);
    const third = request([photo('q.jpg'), photo('r.jpg')], vi.fn());
    requestDropProject(first);
    requestDropProject(second);
    requestDropProject(third);
    await settle();
    expect(matched).toHaveBeenCalledWith({ projectId: 'p1', name: 'Shop' });
    expect(takeDropProjectRequest()).toBe(first);
    expect(takeDropProjectRequest()).toBe(third);
    expect(takeDropProjectRequest()).toBeNull();
    useLibraryStore.setState({ projects: [] });
  });
});

describe('dropped photo previews', () => {
  function urlApi() {
    let next = 0;
    const live = new Set<string>();
    return {
      live,
      createObjectURL: vi.fn((_file: Blob) => { const url = `blob:preview-${(next += 1).toString()}`; live.add(url); return url; }),
      revokeObjectURL: vi.fn((url: string) => { live.delete(url); }),
    };
  }
  const files = ['a.jpg', 'b.PNG', 'c.heic', 'd.webp', 'a.jpg'].map((name) => new File(['x'], name));

  it('makes one URL per photo the browser can draw and none for the rest', () => {
    expect(canPreviewDroppedPhoto({ name: 'IMG.JPEG' })).toBe(true);
    expect(canPreviewDroppedPhoto({ name: 'IMG.HEIC' })).toBe(false);
    expect(canPreviewDroppedPhoto({ name: 'scan.tif' })).toBe(false);
    const api = urlApi();
    const previews = createDropPreviews(files, api);
    expect(previews.urls.map((url) => url !== null)).toEqual([true, true, false, true, true]);
    expect(api.createObjectURL).toHaveBeenCalledTimes(4);
    expect(api.live.size).toBe(4);
  });

  it('revokes a URL once when its photo commits and every remaining one when the landing ends', () => {
    const api = urlApi();
    const previews = createDropPreviews(files, api);
    previews.release(1);
    previews.release(1);
    previews.release(2);
    expect(api.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(api.revokeObjectURL).toHaveBeenCalledWith(previews.urls[1]);
    previews.releaseAll();
    previews.releaseAll();
    expect(api.revokeObjectURL).toHaveBeenCalledTimes(4);
    expect(api.live.size).toBe(0);
  });

  it('claims repeated file names in drop order', () => {
    const previews = createDropPreviews(files, urlApi());
    expect(previews.claim('a.jpg')).toBe(0);
    expect(previews.claim('a.jpg')).toBe(4);
    expect(previews.claim('a.jpg')).toBe(-1);
    expect(previews.claim('d.webp')).toBe(3);
  });

  it('shows grey tiles instead when the browser cannot make URLs', () => {
    expect(createDropPreviews(files, null).urls).toEqual([null, null, null, null, null]);
    const throwing = { createObjectURL: () => { throw new Error('no'); }, revokeObjectURL: vi.fn() };
    expect(createDropPreviews(files, throwing).urls.every((url) => url === null)).toBe(true);
  });
});
