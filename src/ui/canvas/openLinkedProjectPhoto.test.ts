import { describe, expect, it, vi } from 'vitest';

import type { AnyLinkedSource } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { openLinkedProjectPhoto } from './openLinkedProjectPhoto';

function handleSource(name: string, bytes = 'photo', lastModified = 1234): AnyLinkedSource {
  const file = new File([bytes], name, { type: 'image/jpeg', lastModified });
  return {
    kind: 'handle',
    handle: {
      kind: 'file',
      name,
      getFile: async () => file,
    } as unknown as FileSystemFileHandle,
  };
}

function refOf(title: string, source: AnyLinkedSource): LibraryDocumentRef {
  return {
    id: 'photo-1',
    title,
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    source,
    addedAt: 1,
  };
}

describe('openLinkedProjectPhoto', () => {
  it('opens a random-named imported original under the photo title with its extension', async () => {
    const source = handleSource('33222d3f-aec3-4916-a65a-40a93ba0d89f.jpg', 'mug-bytes', 5678);
    const openFileByMode = vi.fn(async () => ({ opened: true }));
    const result = await openLinkedProjectPhoto(refOf('mug-010', source), source, {
      openFileByMode,
      openLibrarySnapshotInTab: vi.fn(),
    });
    expect(result).toEqual({ opened: true, onItsOwn: false });
    const [openedFile] = openFileByMode.mock.calls[0] as unknown as [File];
    expect(openedFile.name).toBe('mug-010.jpg');
    expect(openedFile.type).toBe('image/jpeg');
    expect(openedFile.lastModified).toBe(5678);
    expect(await openedFile.text()).toBe('mug-bytes');
  });

  it('does not double the extension when the photo title already ends with it', async () => {
    const source = handleSource('33222d3f-aec3-4916-a65a-40a93ba0d89f.jpg');
    const openFileByMode = vi.fn(async () => ({ opened: true }));
    await openLinkedProjectPhoto(refOf('mug-010.JPG', source), source, {
      openFileByMode,
      openLibrarySnapshotInTab: vi.fn(),
    });
    const [openedFile] = openFileByMode.mock.calls[0] as unknown as [File];
    expect(openedFile.name).toBe('mug-010.JPG');
  });

  it('keeps the file name for any ordinary linked photo', async () => {
    const source = handleSource('IMG_4021.jpg');
    const openFileByMode = vi.fn(async () => ({ opened: true }));
    await openLinkedProjectPhoto(refOf('Hero Mug', source), source, {
      openFileByMode,
      openLibrarySnapshotInTab: vi.fn(),
    });
    const [openedFile] = openFileByMode.mock.calls[0] as unknown as [File];
    expect(openedFile.name).toBe('IMG_4021.jpg');
  });
});
