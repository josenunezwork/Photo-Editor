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

describe('hub drop routing', () => {
  it('uses project folder scan limits only for drops on the open hub', () => {
    expect(dropFolderScanOptions(true)).toEqual({ maxDepth: 6, maxFiles: 5_000 });
    expect(dropFolderScanOptions(false)).toEqual({ maxDepth: 2, maxFiles: 200 });
  });

  it('sends two or more photos dropped on the open hub to a new project', () => {
    expect(DROP_PROJECT_MIN_PHOTOS).toBe(2);
    expect(hubDropRoutesToProject(true, ['a.jpg', 'b.JPEG', 'c.png', 'd.webp', 'e.jpg'])).toBe(true);
    expect(hubDropRoutesToProject(true, ['a.jpg', 'b.png'])).toBe(true);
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
