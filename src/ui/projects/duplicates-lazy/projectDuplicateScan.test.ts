import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { projectUnsavedPhotoIds } from '@/ui/projects/projectEditorSession';
import { duplicateExtras } from './duplicateGroups';
import { scanProjectDuplicates } from './projectDuplicateScan';

vi.mock('@/ui/projects/projectEditorSession', () => ({ projectUnsavedPhotoIds: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());

it('keeps the photo that is open with unsaved work, and holds it back when the other copy is chosen', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.mocked(projectUnsavedPhotoIds).mockReturnValue(new Set(['b']));
  const photo = (id: string): LibraryDocumentRef => {
    const handle = { kind: 'file', name: `${id}.jpg`, queryPermission: async () => 'granted', getFile: async () => new File(['same bytes'], `${id}.jpg`) };
    return { id, title: id, width: 100, height: 100, addedAt: 1, thumbnail: null, layerCount: 1,
      source: { kind: 'handle', handle: handle as unknown as FileSystemFileHandle } };
  };
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [photo('a'), photo('b')] };
  const { groups } = await scanProjectDuplicates(project, new AbortController().signal, () => {});
  expect(groups.map(group => group.map(entry => entry.ref.id))).toEqual([['b', 'a']]);
  const [open, other] = groups[0]!;
  expect(duplicateExtras(open!, other!)).toMatchObject({ onlyAlike: false, edits: true });
  expect(duplicateExtras(other!, open!).edits).toBe(false);
});
