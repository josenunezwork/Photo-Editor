import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import * as snapshots from '@/lib/library/projectDocuments';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { IndexedDbTileStore } from '@/lib/platform/tileStore';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createProjectMethodLibraryPorts, stageProjectMethodSnapshot } from './projectMethodLibrary';
import { keepProjectMethodResults, undoProjectMethodResult, type ProjectMethodKeepPorts } from './projectMethodKeep';
import { projectMethodSource } from './projectMethodTypes';

// Background (prepared) Method Keep of a photo linked through a desktop folder grant: the original is archived
// in the project as the prior version, the folder file is re-read and must match the witness bytes, and the
// link moves into `originalFolder`. Nothing is ever written to the folder.
const GRANT = 'a'.repeat(32);
const PATH = 'shoots/day 1/photo.png';
const initial = useEditorStore.getState();
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { useEditorStore.setState(initial, true); vi.unstubAllGlobals(); installPlatformHost(webPlatformHost); });

function fakeFolders(bytes: () => Uint8Array) {
  const reads: { grantId: string; path: string }[] = [];
  const refused = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
  const folders = {
    read: async (request: { grantId: string; path: string }) => { reads.push(request); return { ok: true as const, value: bytes() }; },
    grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shoots' }] }),
    pick: refused, entries: refused, write: refused, reveal: refused, watch: refused, unwatch: refused, forget: refused,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return { reads, refused };
}

async function setup(source: 'folder' | 'handle') {
  const s = await methodJobTestSetup(undefined, source === 'folder' ? 'folder' : true);
  await s.coordinator.runNext();
  const sample = s.sources[0]!;
  const before = createDocument({ name: 'Photo', width: sample.width, height: sample.height,
    layers: [createRasterLayer({ name: 'Original', width: sample.width, height: sample.height })] });
  before.revision = 1;
  await saveProject(s.project);
  useEditorStore.getState().setDocument(before);
  const captureSnapshot = vi.fn(async (): Promise<snapshots.AuthoritativeSavedProjectDocumentSnapshot> =>
    ({ tileDocumentId: String(crypto.randomUUID()), estimatedBytes: 1000, fidelity: 'editable' }));
  const renderer = { readCompositePixelsSrgb: vi.fn(() => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() })),
    readEarlierCompositePixelsSrgb: () => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() }),
    uploadAndVerifyPixelsToLayerChecked: vi.fn(() => true), uploadMaskDataTopDown: () => undefined, disposeLayerResource: vi.fn(), invalidate: () => undefined };
  let open = false;
  const ports = createProjectMethodLibraryPorts({ database: s.database, readSource: s.publication.readSource, getProject: loadProject,
    withPhoto: async (_projectId, _refId, run) => run({ document: useEditorStore.getState().document!, renderer, assertActive: () => true,
      captureSnapshot, captureThumbnail: async () => null }),
    // Closed photo: only the prepared (background) path can publish it.
    openPhotoHistory: () => open ? { document: useEditorStore.getState().document!, history: useEditorStore.getState().history } : null,
    onProjectChanged: vi.fn(), cloudBackupEnabled: () => false });
  return { ...s, before, ports, captureSnapshot, setOpen: (v: boolean) => { open = v; } };
}

type Scenario = 'same file' | 'changed bytes' | 'other size' | 'other path' | 'other grant' | 'no original' | 'no host';

async function keepPrepared(scenario: Scenario | 'handle') {
  const s = await setup(scenario === 'handle' ? 'handle' : 'folder');
  const original = (await loadProject(s.project.id))!;
  const ref = original.documents[0]!;
  const sample = s.sources[0]!;
  const bytes = new Uint8Array(sample.rgba);
  const changed = bytes.slice();
  changed[0] ^= 0xff;
  const latest = scenario === 'changed bytes' ? changed : scenario === 'other size' ? new Uint8Array([...bytes, 0]) : bytes;
  const folders = fakeFolders(() => latest.slice());
  if (scenario === 'no host') installPlatformHost(webPlatformHost);

  const candidate = (await s.database.readMethodCandidate('method-job', 0))!;
  const { width, height, rgba } = candidate.candidate.preview;
  const composite = { width, height, data: rgba };
  const document = { ...createDocument({ name: ref.title, width, height, layers: [createRasterLayer({ name: 'Original', width, height })] }),
    revision: s.before.revision + 1 };
  const snapshot = snapshots.prepareProjectDocumentSnapshot({ document, composite, fidelity: 'editable', readLayerPixels: () => composite }, new Set());
  const originalSnapshot = scenario === 'no original' ? undefined : snapshots.prepareProjectDocumentSnapshot({ document: s.before,
    composite: { width: sample.width, height: sample.height, data: bytes }, fidelity: 'editable',
    readLayerPixels: () => ({ width: sample.width, height: sample.height, data: bytes }) }, new Set());
  const capturedRef = scenario === 'other path' ? { ...ref, source: { kind: 'folder' as const, grantId: GRANT, path: 'shoots/day 2/photo.png' } }
    : scenario === 'other grant' ? { ...ref, source: { kind: 'folder' as const, grantId: 'b'.repeat(32), path: PATH } } : ref;
  const staged = stageProjectMethodSnapshot(snapshot, async () => null, undefined, originalSnapshot);
  const discard = vi.spyOn(staged, 'discard');
  const bundle = { jobId: 'method-job', ordinal: 0, candidateId: candidate.id, payloadDigest: candidate.payloadDigest, snapshot,
    originalSnapshot, ref: capturedRef, thumbnail: 'data:image/png;base64,iVBORw0KGgoA', staged };
  const prepareKeep: NonNullable<ProjectMethodKeepPorts['prepareKeep']> = () => ({
    async takeNext() { return { index: 0, result: bundle }; },
    dispose: () => staged.discard(),
  });
  // A folder witness records the read-time lastModified, which never matches a later read; a handle's is stable.
  const readAt = scenario === 'handle' ? 1234 : 99;
  const handleFile = new File([bytes], 'photo.png', { lastModified: 1234 });
  const getProject = async (id: string) => {
    const project = await loadProject(id);
    const row = project?.documents[0];
    if (row?.source.kind === 'handle') {
      Object.defineProperties(row.source.handle, { getFile: { value: async () => handleFile }, isSameEntry: { value: async () => true } });
    }
    return project;
  };
  const publishPrepared: NonNullable<ProjectMethodKeepPorts['publishPrepared']> = (request, ...args) => {
    const witness = { ...projectMethodSource(request.target), revision: `file:${readAt}:${bytes.byteLength}` };
    return s.ports.publishPrepared({ ...request, target: { ...request.target, sourceJson: JSON.stringify(witness) } }, ...args);
  };
  const outcome = await keepProjectMethodResults('method-job', [0], { ...s.ports, getProject, prepareKeep, publishPrepared });
  return { s, original, bytes, outcome, folders, discard };
}

it('keeps a closed folder photo on the prepared path, archives its original and restores the folder link on Undo', async () => {
  const { s, original, bytes, outcome, folders } = await keepPrepared('same file');
  expect(outcome).toEqual(['kept']);
  // The foreground path never ran; the folder was read once for the recheck and never written.
  expect(s.captureSnapshot).not.toHaveBeenCalled();
  expect(folders.reads).toEqual([{ grantId: GRANT, path: PATH }]);
  expect(folders.refused).not.toHaveBeenCalled();
  const kept = (await loadProject(s.project.id))!.documents[0]!;
  expect(kept.source.kind).toBe('snapshot');
  expect(kept.originalFolder).toEqual({ grantId: GRANT, path: PATH });
  expect('originalHandle' in kept).toBe(false);
  expect(kept.versions).toHaveLength(1);
  expect((await snapshots.loadProjectDocumentComposite(kept.versions![0]!.tileDocumentId))?.data).toEqual(bytes);

  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const restored = (await loadProject(s.project.id))!.documents[0]!;
  expect(restored).toEqual(original.documents[0]);
  expect(restored.source).toEqual({ kind: 'folder', grantId: GRANT, path: PATH });
  expect('originalFolder' in restored).toBe(false);
});

it.each(['changed bytes', 'other size', 'other path', 'other grant', 'no original', 'no host'] as const)(
  'refuses a prepared folder Keep with nothing published (%s)', async scenario => {
    const { s, original, outcome, folders, discard } = await keepPrepared(scenario);
    expect(outcome).not.toEqual(['kept']);
    expect(await loadProject(s.project.id)).toEqual(original);
    expect((await s.database.loadItemWithJob('method-job', 0)).item?.methodKeep).toBeUndefined();
    const tiles = new IndexedDbTileStore({ databaseName: snapshots.PROJECT_SNAPSHOT_TILE_DATABASE });
    expect(await tiles.loadDocuments()).toEqual([]);
    expect(discard).toHaveBeenCalled();
    expect(folders.refused).not.toHaveBeenCalled();
    // Identity refusals happen before any read; byte refusals read exactly once.
    expect(folders.reads.length).toBe(['changed bytes', 'other size'].includes(scenario) ? 1 : 0);
  });

it('never reads the folder section for a handle photo', async () => {
  const { s, outcome, folders } = await keepPrepared('handle');
  expect(outcome).toEqual(['kept']);
  expect(folders.reads).toEqual([]);
  const kept = (await loadProject(s.project.id))!.documents[0]!;
  expect(kept.originalHandle).toBeDefined();
  expect('originalFolder' in kept).toBe(false);
});
