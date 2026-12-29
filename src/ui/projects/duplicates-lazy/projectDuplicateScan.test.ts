import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { saveProjectDocumentSnapshotDetailed } from '@/lib/library/projectDocuments';
import { readRecoveryInventory, type StoredSession } from '@/lib/platform/lazySessionRecovery';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { projectUnsavedPhotoIds } from '@/ui/projects/projectEditorSession';
import { duplicateExtras } from './duplicateGroups';
import { photoDetails, scanProjectDuplicates } from './projectDuplicateScan';

vi.mock('@/ui/projects/projectEditorSession', () => ({ projectUnsavedPhotoIds: vi.fn() }));
vi.mock('@/lib/platform/lazySessionRecovery', async original => ({ ...await original<typeof import('@/lib/platform/lazySessionRecovery')>(), readRecoveryInventory: vi.fn(async () => ({ status: 'read', sessions: [] })) }));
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

it('keeps the photo another window has open with unsaved work', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.mocked(projectUnsavedPhotoIds).mockReturnValue(new Set());
  const copy = { kind: 'tiled-v2', tabId: 'elsewhere', projectLink: { projectId: 'p', refId: 'b' } } as unknown as StoredSession;
  // As the real inventory: a copy an open window holds is listed only when no lock manager filters it.
  vi.mocked(readRecoveryInventory).mockImplementation(async options => ({ status: 'read', sessions: options?.lockManager === null ? [copy] : [] }));
  const photo = (id: string): LibraryDocumentRef => {
    const handle = { kind: 'file', name: `${id}.jpg`, queryPermission: async () => 'granted', getFile: async () => new File(['same bytes'], `${id}.jpg`) };
    return { id, title: id, width: 100, height: 100, addedAt: 1, thumbnail: null, layerCount: 1,
      source: { kind: 'handle', handle: handle as unknown as FileSystemFileHandle } };
  };
  const { groups } = await scanProjectDuplicates({ id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [photo('a'), photo('b')] }, new AbortController().signal, () => {});
  expect(groups.map(group => group.map(entry => entry.ref.id))).toEqual([['b', 'a']]);
});

it('does not take a 16-bit photo and its 8-bit copy for equal, although their stored pictures are', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const layer = createRasterLayer({ name: 'Photo', width: 2, height: 2 });
  const document = createDocument({ name: 'Photo', width: 2, height: 2, layers: [layer] });
  const picture = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(90) }, deep = { width: 4, height: 2, data: new Uint8ClampedArray(32).fill(7) };
  const store = async (id: string, bitDepth?: 16): Promise<LibraryDocumentRef> => {
    const { tileDocumentId } = await saveProjectDocumentSnapshotDetailed({ document: { ...document, ...(bitDepth ? { bitDepth } : {}) }, fidelity: 'editable', composite: picture,
      readLayerPixels: () => picture, readLayerDeepPixels: () => bitDepth ? deep : null, readMaskPixels: () => null });
    return { id, title: id, width: 2, height: 2, addedAt: 1, thumbnail: null, layerCount: 1, source: { kind: 'snapshot', tileDocumentId } };
  };
  const read = async (ref: LibraryDocumentRef) => (await photoDetails(ref, new AbortController().signal)).exact;
  const [eight, sixteen, again] = [await store('eight'), await store('sixteen', 16), await store('again', 16)];
  expect(await read(sixteen)).not.toBe(await read(eight));
  expect(await read(again)).toBe(await read(sixteen));
});
