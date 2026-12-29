import { afterEach, describe, expect, it, vi } from 'vitest';

const read = vi.hoisted(() => ({ file: null as File | null }));
vi.mock('@/lib/library/linkedFileToOpen', () => ({ readLinkedFileToOpen: async () => ({ kind: 'file', isLinkedFile: true, file: read.file, handle: null }) }));

import { openLinkedProjectPhoto } from './openLinkedProjectPhoto';

async function openedName(fileName: string): Promise<string> {
  read.file = new File(['x'], fileName, { type: 'image/jpeg' });
  let name = '';
  const openFileByMode = (async (file: File) => { name = file.name; return { opened: true }; }) as unknown as Parameters<typeof openLinkedProjectPhoto>[2]['openFileByMode'];
  const source = { kind: 'handle', handle: { name: fileName } };
  await openLinkedProjectPhoto({ id: 'a', title: 'mug-008', source } as never, source as never,
    { openFileByMode, openLibrarySnapshotInTab: (async () => ({ opened: true })) as never });
  return name;
}

describe('the name a project photo opens under', () => {
  afterEach(() => { read.file = null; });
  it('is the photo’s own when the app stored the original under a made-up name', async () => {
    expect(await openedName('33222d3f-aec3-4916-a65a-40a93ba0d89f.jpg')).toBe('mug-008.jpg');
    expect(await openedName('IMG_2041.jpg')).toBe('IMG_2041.jpg');
  });
});
