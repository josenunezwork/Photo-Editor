import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProject, mutateProject, saveProject } from '@/lib/library/libraryDb';
import type * as snapshots from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createProjectMethodLibraryPorts } from './projectMethodLibrary';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';

// Method Keep/Undo on a photo linked through a desktop folder grant: the link moves into
// `originalFolder` on Keep and back into `source` on Undo, the twin of `originalHandle`.
const initial = useEditorStore.getState();
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { useEditorStore.setState(initial, true); vi.unstubAllGlobals(); installPlatformHost(webPlatformHost); });

async function setup(source: 'folder' | 'handle') {
  const s = await methodJobTestSetup(undefined, source === 'folder' ? 'folder' : true);
  await s.coordinator.runNext();
  const sample = s.sources[0]!;
  const before = createDocument({ name: 'Photo', width: sample.width, height: sample.height,
    layers: [createRasterLayer({ name: 'Original', width: sample.width, height: sample.height })] });
  before.revision = 1;
  await saveProject(s.project);
  useEditorStore.getState().setDocument(before);
  const renderer = { readCompositePixelsSrgb: vi.fn(() => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() })),
    readEarlierCompositePixelsSrgb: () => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() }),
    uploadAndVerifyPixelsToLayerChecked: vi.fn(() => true), uploadMaskDataTopDown: () => undefined, disposeLayerResource: vi.fn(), invalidate: () => undefined };
  const captureSnapshot = vi.fn(async (_document: typeof before): Promise<snapshots.AuthoritativeSavedProjectDocumentSnapshot> =>
    ({ tileDocumentId: String(crypto.randomUUID()), estimatedBytes: 1000, fidelity: 'editable' }));
  // Undo re-reads the kept-from file (folder or handle), which still holds the witnessed bytes.
  const refused = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
  installPlatformHost({ ...webPlatformHost, folders: { read: async () => ({ ok: true as const, value: sample.rgba.slice() }),
    grants: async () => ({ ok: true as const, value: [{ id: 'a'.repeat(32), name: 'Shoots' }] }),
    pick: refused, entries: refused, write: refused, reveal: refused, watch: refused, unwatch: refused, forget: refused,
    onChanged: () => () => {} } as unknown as PlatformFoldersSection });
  const getProject = async (id: string) => {
    const project = await loadProject(id);
    const handle = project?.documents[0]?.originalHandle;
    if (handle) Object.defineProperty(handle, 'getFile', { value: async () => new File([sample.rgba.slice()], 'photo.png') });
    return project;
  };
  const ports = createProjectMethodLibraryPorts({ database: s.database, readSource: s.publication.readSource, getProject,
    withPhoto: async (_projectId, _refId, run) => run({ document: useEditorStore.getState().document!, renderer, assertActive: () => true,
      captureSnapshot, captureThumbnail: async () => null }),
    openPhotoHistory: () => ({ document: useEditorStore.getState().document!, history: useEditorStore.getState().history }),
    onProjectChanged: vi.fn(), cloudBackupEnabled: () => false });
  return { ...s, before, ports, captureSnapshot };
}
const row = async (projectId: string): Promise<LibraryDocumentRef> => (await loadProject(projectId))!.documents[0]!;

it('moves a folder link into originalFolder on Method Keep and restores it exactly on Undo', async () => {
  const s = await setup('folder');
  const before = structuredClone(await row(s.project.id));
  expect(before.source).toEqual({ kind: 'folder', grantId: 'a'.repeat(32), path: 'shoots/day 1/photo.png' });

  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = await row(s.project.id);
  expect(kept.source.kind).toBe('snapshot');
  expect(kept.originalFolder).toEqual({ grantId: 'a'.repeat(32), path: 'shoots/day 1/photo.png' });
  expect('originalHandle' in kept).toBe(false);
  expect(kept.versions).toHaveLength(1);
  // The original pixels were captured as the archived version, as for a handle photo.
  expect(s.captureSnapshot).toHaveBeenCalledTimes(2);

  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const restored = await row(s.project.id);
  expect(restored).toEqual(before);
  expect(restored.source).toEqual({ kind: 'folder', grantId: 'a'.repeat(32), path: 'shoots/day 1/photo.png' });
  expect('originalFolder' in restored).toBe(false);
  expect(useEditorStore.getState().document).toBe(s.before);
});

it('refuses Undo when the kept folder photo lost its originalFolder after Keep', async () => {
  const s = await setup('folder');
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  await mutateProject(s.project.id, project => ({ ...project, updatedAt: project.updatedAt + 1,
    documents: project.documents.map((ref, index) => {
      if (index !== 0) return ref;
      const { originalFolder: _dropped, ...rest } = ref;
      return rest;
    }) }));
  const lost = await row(s.project.id);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).not.toBe('undone');
  expect(await row(s.project.id)).toEqual(lost);
});

it('keeps a handle-only photo free of any originalFolder key through Keep and Undo', async () => {
  const s = await setup('handle');
  const before = structuredClone(await row(s.project.id));
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = await row(s.project.id);
  expect(kept.originalHandle).toBeDefined();
  expect('originalFolder' in kept).toBe(false);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const restored = await row(s.project.id);
  expect(restored).toEqual(before);
  expect(Object.keys(restored)).toEqual(Object.keys(before));
  expect('originalFolder' in restored).toBe(false);
});
