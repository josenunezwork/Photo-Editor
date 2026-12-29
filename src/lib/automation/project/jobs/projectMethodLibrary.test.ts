import { describe } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cancelFreshTileProvisioningV1, libraryThumbnailDataUrl, loadProject, loadTileMaintenanceRecords, saveProject, mutateProject, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import * as libraryDb from '@/lib/library/libraryDb';
import { loadProjectDocumentSnapshotResource, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, saveProjectDocumentSnapshotAtIdV1 } from '@/lib/library/projectDocuments';
import * as snapshots from '@/lib/library/projectDocuments';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import * as editorStore from '@/state/editorStore';
import { sha256Text } from '@/lib/automation/core/digest';
import { projectPhotoLockKey } from '@/lib/library/projectPhotoOpenLock';
import * as projectTabPresence from '@/lib/library/libraryNotifications';
import { IndexedDbTileStore } from '@/lib/platform/tileStore';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_PUBLICATIONS_STORE, AutomationJobsDatabase } from './database';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createProjectMethodLibraryPorts, stageProjectMethodSnapshot } from './projectMethodLibrary';
import { SMALL_LAYERS_AVERAGED_AT } from './projectMethodEarlierDrawing';
import { keepProjectMethodResults, undoProjectMethodResult, reconcileProjectMethodKeep, reconcileProjectMethodUndo, type ProjectMethodKeepPorts } from './projectMethodKeep';
import { ProjectMethodEditorConflictError, projectMethodSource } from './projectMethodTypes';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';

const initial = useEditorStore.getState();
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { useEditorStore.setState(initial, true); vi.unstubAllGlobals(); });
/** Legacy rows can already hold a shared ref ID; current writers refuse to create one, so the test writes the row directly. */
async function putLegacyRow(project: unknown) {
  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('gimpshop-library');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('projects', 'readwrite');
      tx.objectStore('projects').put(project);
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}
async function setup(handleSource = false, storeOriginal = false, pauseAfterFirst = false) {
  const s = await methodJobTestSetup(undefined, handleSource);
  if (pauseAfterFirst) {
    // Paused while the second photo is read: a pause noticed at a photo's write keeps that photo pending, so the
    // first photo is made and stored and the second is not.
    const read = s.publication.readSource.getMockImplementation()!;
    s.publication.readSource.mockImplementationOnce(read).mockImplementationOnce(async (project, id) => {
      await s.database.requestControl('method-job', 'pause', 'person');
      return read(project, id);
    });
  }
  await s.coordinator.runNext();
  const source = s.sources[0]!;
  const before = createDocument({ name: 'Photo', width: source.width, height: source.height,
    layers: [createRasterLayer({ name: 'Original', width: source.width, height: source.height })] });
  before.revision = 1;
  if (storeOriginal) {
    const original = { width: source.width, height: source.height, data: source.rgba };
    await saveProjectDocumentSnapshotAtIdV1({ document: before, composite: original, readLayerPixels: () => original, fidelity: 'editable' }, 'head-0');
    s.project.documents[0]!.thumbnail = 'data:image/png;base64,iVBORw0KGgo=';
  }
  await saveProject(s.project);
  useEditorStore.getState().setDocument(before);
  let open = true; let active = true;
  let editorConflict: ProjectMethodEditorConflictError | null = null;
  const readCompositePixelsSrgb = vi.fn(() => ({ width: source.width, height: source.height, data: source.rgba.slice() }));
  const uploadAndVerifyPixelsToLayerChecked = vi.fn(() => true);
  const renderer = { readCompositePixelsSrgb, readEarlierCompositePixelsSrgb: () => readCompositePixelsSrgb.mock.results.at(-1)!.value, uploadAndVerifyPixelsToLayerChecked, uploadMaskDataTopDown: () => undefined,
    disposeLayerResource: vi.fn(), invalidate: () => undefined };
  const captureThumbnail = vi.fn(async () => storeOriginal ? 'data:image/png;base64,iVBORw0KGgoA' : null);
  const captureSnapshot = vi.fn(async (_document: typeof before): Promise<snapshots.AuthoritativeSavedProjectDocumentSnapshot> =>
    ({ tileDocumentId: String(crypto.randomUUID()), estimatedBytes: 1000, fidelity: 'editable' }));
  const onProjectChanged = vi.fn();
  let transient = false;
  // A stored handle is a plain clone; Undo re-reads the kept-from file, which still holds the witnessed bytes.
  const getProject = async (id: string) => {
    const project = await loadProject(id);
    for (const row of project?.documents ?? []) {
      if (row.originalHandle && !('getFile' in row.originalHandle)) {
        Object.defineProperty(row.originalHandle, 'getFile', { value: async () => new File([source.rgba.slice()], 'photo.png') });
      }
    }
    return project;
  };
  const ports = createProjectMethodLibraryPorts({ database: s.database, readSource: s.publication.readSource, getProject,
    withPhoto: async (_projectId, _refId, run) => {
      if (editorConflict) throw editorConflict;
      if (!active) throw new Error('Editor tab switch refused');
      const editor = useEditorStore.getState();
      const isolationToken = transient ? editor.acquireDocumentIsolation(editor.document!.id) : undefined;
      try {
        return await run({ document: editor.document!, renderer, isolationToken, assertActive: () => active, captureSnapshot, captureThumbnail });
      } finally {
        if (isolationToken) editor.releaseDocumentIsolation(isolationToken, () => true);
      }
    },
    openPhotoHistory: () => open ? background ?? { document: useEditorStore.getState().document!, history: useEditorStore.getState().history } : null,
    onProjectChanged, cloudBackupEnabled: () => false });
  let background: { document: typeof before; history: typeof initial.history } | null = null;
  return { ...s, before, ports, renderer, captureSnapshot, readCompositePixelsSrgb, uploadAndVerifyPixelsToLayerChecked, onProjectChanged,
    setTransient: () => { transient = true; },
    setActive: (v: boolean) => { active = v; }, setOpen: (v: boolean) => { open = v; },
    setEditorConflict: (error: ProjectMethodEditorConflictError) => { editorConflict = error; },
    setBackground: (v: typeof background) => { background = v; } };
}
function abortProjectWrite(beforeAbort: () => void = () => undefined, projectId?: string) {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'projects' && (projectId === undefined || (args[0] as { id: string }).id === projectId)) {
      beforeAbort(); throw new Error('Save failed');
    }
    return put.apply(this, args);
  });
}

it.each(['Keep intent', 'Keep marker', 'Keep photo', 'Keep settlement', 'Undo intent', 'Undo photo', 'Undo settlement'])('reports quota at the %s write without publishing the photo or History', async (stage) => {
  const s = await setup();
  const undo = stage.startsWith('Undo');
  if (undo) expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const before = useEditorStore.getState();
  const project = await loadProject(s.project.id);
  const item = (await s.database.listItems('method-job')).items[0];
  const store = stage.endsWith('settlement') ? 'imageMethods' : stage.endsWith('photo') ? 'projects'
    : stage === 'Keep marker' ? AUTOMATION_METHOD_PUBLICATIONS_STORE : AUTOMATION_JOB_ITEMS_STORE;
  const operation = stage === 'Keep marker' ? 'add' : 'put';
  const write = IDBObjectStore.prototype[operation];
  const onStorageRefusal = vi.fn();
  const ports = { ...s.ports, onStorageRefusal };
  const quota = vi.spyOn(IDBObjectStore.prototype, operation).mockImplementation(function (this: IDBObjectStore, ...args) {
    const row = args[0] as { id?: unknown; methodKeep?: { state?: string }; journal?: { state?: string } };
    const targeted = store === 'projects' ? row.id === s.project.id
      : store === 'imageMethods' ? row.journal?.state === (undo ? 'undone' : 'kept')
        : operation === 'add' || row.methodKeep?.state === (undo ? 'undo-intent' : 'intent');
    if (this.name === store && targeted) {
      throw new DOMException('Injected quota refusal.', 'QuotaExceededError');
    }
    return write.apply(this, args);
  });
  try {
    if (undo) expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undo-storage');
    else expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual(['keep-storage']);
  } finally { quota.mockRestore(); }
  expect(onStorageRefusal).toHaveBeenCalledExactlyOnceWith(0,
    expect.stringMatching(/Storage is full, so .*in Projects.*about [\d.]+ [KMG]?B needed/u));
  expect(await loadProject(s.project.id)).toEqual(project);
  expect((await s.database.listItems('method-job')).items[0]?.methodKeep).toEqual(item?.methodKeep);
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
  expect(useEditorStore.getState().dirty).toBe(before.dirty);
  if (undo) expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  else expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
});

it.each(['keep', 'undo', 'repeat Keep'] as const)('refuses cross-tab %s before writing an intent or a photo', async action => {
  const s = await setup();
  if (action !== 'keep') expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  if (action === 'repeat Keep') expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const refId = s.project.documents[0]!.id;
  const foreignLock = { name: `${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoOpen)}:${projectPhotoLockKey(s.project.id, refId)}`,
    mode: 'shared' as const, clientId: 'another-browser-tab' };
  const query = navigator.locks.query.bind(navigator.locks);
  const remote = vi.spyOn(navigator.locks, 'query').mockImplementation(async () => {
    const snapshot = await query();
    return { ...snapshot, held: [...(snapshot.held ?? []), foreignLock] };
  });
  const before = await loadProject(s.project.id);
  const write = vi.spyOn(s.database, 'writeMethodKeepJournal');
  const editor = useEditorStore.getState().document;
  try {
    const outcome = action === 'undo' ? [await undoProjectMethodResult('method-job', 0, s.ports)]
      : await keepProjectMethodResults('method-job', [0], s.ports);
    expect(outcome).toEqual(['open-in-other-tab']);
    expect(write).not.toHaveBeenCalled();
    expect(await loadProject(s.project.id)).toEqual(before);
    expect(useEditorStore.getState().document).toBe(editor);
  } finally { remote.mockRestore(); write.mockRestore(); }
});

it('skips the busy Undo row and rereads its settled journal after lock release', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  let pauseReached!: () => void;
  let resume!: () => void;
  const paused = new Promise<void>(resolve => { pauseReached = resolve; });
  const wait = new Promise<void>(resolve => { resume = resolve; });
  const undoing = undoProjectMethodResult('method-job', 0, {
    ...s.ports,
    undo: (request, start) => s.ports.undo(request, async () => {
      const started = await start();
      pauseReached();
      await wait;
      return started;
    }),
  });
  let interrupted: Awaited<ReturnType<typeof s.database.listItems>>['items'][number] | undefined;
  try {
    await Promise.race([paused, undoing.then(outcome => { throw new Error(`Undo did not pause: ${outcome}`); })]);
    const [item] = (await s.database.listItems('method-job')).items;
    interrupted = item;
    expect(item!.methodKeep!.state).toBe('undo-intent');
    expect(await reconcileProjectMethodUndo('method-job', item!, s.ports)).toBe('uncertain');
    expect(await reconcileProjectMethodUndo('method-job', item!, s.ports, 'review')).toBe('peer-busy');
    const name = `${scopedResourceName(PROCESS_RESOURCE_NAMES.methodKeepItem)}:${JSON.stringify(['method-job', 0])}`;
    expect((await navigator.locks.query()).pending?.some(lock => lock.name === name)).toBe(false);
  } finally { resume(); await undoing; }
  expect(await undoing).toBe('undone');
  expect(await reconcileProjectMethodUndo('method-job', interrupted!, s.ports, 'review')).toBe('undone');
  expect((await s.database.listItems('method-job')).items[0]?.methodKeep?.state).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
});

it('leaves an Undo intent intact when a peer is detected without Web Locks', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const [kept] = (await s.database.listItems('method-job')).items;
  const intent = { ...kept!.methodKeep!, state: 'undo-intent' as const };
  expect((await s.database.writeMethodKeepJournal('method-job', 0, kept!.methodKeep!, intent)).status).toBe('updated');
  const [interrupted] = (await s.database.listItems('method-job')).items;
  vi.stubGlobal('navigator', {});
  const peer = vi.spyOn(projectTabPresence, 'anotherProjectTabDetected').mockResolvedValue(true);
  try {
    expect(await reconcileProjectMethodUndo('method-job', interrupted!, s.ports, 'review')).toBe('peer-busy');
    expect((await s.database.listItems('method-job')).items[0]?.methodKeep).toEqual(intent);
    peer.mockResolvedValue(false);
    expect(await reconcileProjectMethodUndo('method-job', interrupted!, s.ports, 'review')).toBe('kept');
  } finally { peer.mockRestore(); }
});

it.each(['local', 'peer'] as const)('preserves a %s editor conflict before Keep starts its journal', async origin => {
  const s = await setup();
  s.setEditorConflict(new ProjectMethodEditorConflictError(origin));
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual([`editor-conflict-${origin}`]);
  expect(s.captureSnapshot).not.toHaveBeenCalled();
  expect((await s.database.listItems('method-job')).items[0]?.methodKeep).toBeUndefined();
  expect((await loadProject(s.project.id))?.documents[0]).toEqual(s.project.documents[0]);
});

it('publishes one editable version/command and restores the exact project ref and document on explicit Undo', async () => {
  const s = await setup();
  const before = structuredClone((await loadProject(s.project.id))!.documents[0]);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(before);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

async function detachedPreparation(s: Awaited<ReturnType<typeof setup>>, order = [0], readyOrder = [...order.keys()]) {
  const original = (await loadProject(s.project.id))!;
  const bundles = await Promise.all(order.map(async ordinal => {
    const candidate = (await s.database.readMethodCandidate('method-job', ordinal))!;
    const ref = original.documents[ordinal]!;
    const { width, height, rgba } = candidate.candidate.preview;
    const composite = { width, height, data: rgba };
    const document = { ...createDocument({ name: ref.title, width, height,
      layers: [createRasterLayer({ name: 'Original', width, height })] }), revision: s.before.revision + 1 };
    const snapshot = snapshots.prepareProjectDocumentSnapshot({ document, composite,
      fidelity: 'editable', readLayerPixels: () => composite }, new Set());
    return { jobId: 'method-job', ordinal, candidateId: candidate.id, payloadDigest: candidate.payloadDigest, snapshot, ref,
      thumbnail: 'data:image/png;base64,iVBORw0KGgoA' };
  }));
  const dispose = vi.fn();
  const prepareKeep: NonNullable<ProjectMethodKeepPorts['prepareKeep']> = () => ({
    async takeNext(remaining) {
      const index = readyOrder.find(i => remaining.has(i))!;
      return { index, result: bundles[index] ?? null };
    },
    dispose,
  });
  return { original, bundles, prepareKeep, dispose };
}

it('commits a ready detached photo ahead of a slow one, preserves History, and restores the exact source and thumbnail', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const order = [2, 0, 1];
  const { original, prepareKeep, dispose } = await detachedPreparation(s, order, [1, 0, 2]);
  const originalThumbnail = await libraryThumbnailDataUrl(original.documents[0]!.thumbnail);
  expect(originalThumbnail).toBeTruthy();
  const prepareWithThumbnail: NonNullable<ProjectMethodKeepPorts['prepareKeep']> = (...args) => {
    const prepared = prepareKeep(...args)!;
    return { ...prepared, async takeNext(remaining) {
      const selection = await prepared.takeNext(remaining);
      return selection.result?.ordinal === 0
        ? { ...selection, result: { ...selection.result, priorThumbnail: originalThumbnail! } } : selection;
    } };
  };
  const write = vi.spyOn(s.database, 'writeMethodKeepJournal');
  const state = useEditorStore.getState();
  const readThumbnail = vi.spyOn(libraryDb, 'libraryThumbnailDataUrl');
  try {
    expect(await keepProjectMethodResults('method-job', order, { ...s.ports, prepareKeep: prepareWithThumbnail }, undefined, 'ready-only'))
      .toEqual(['kept', 'kept', 'kept']);
    expect(readThumbnail).not.toHaveBeenCalledWith(original.documents[0]!.thumbnail);
  } finally { readThumbnail.mockRestore(); }
  expect(write.mock.calls.map(([, ordinal, , journal]) => [ordinal, journal.state]))
    .toEqual([0, 2, 1].map(ordinal => [ordinal, 'intent']));
  expect((await s.database.listItems('method-job')).items.map(item => item.methodKeep?.state)).toEqual(['kept', 'kept', 'kept']);
  expect(dispose).toHaveBeenCalledOnce();
  expect(s.captureSnapshot).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(state.document);
  expect(useEditorStore.getState().history).toBe(state.history);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const restored = (await loadProject(s.project.id))!.documents[0]!;
  expect({ ...restored, thumbnail: await libraryThumbnailDataUrl(restored.thumbnail) }).toEqual({ ...original.documents[0],
    thumbnail: originalThumbnail });
  expect(await snapshots.loadProjectDocumentComposite('head-0')).toEqual({
    width: s.sources[0]!.width, height: s.sources[0]!.height, data: s.sources[0]!.rgba,
  });
});

it('stops after a ready photo settles and leaves earlier, slower selections untouched', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, prepareKeep } = await detachedPreparation(s, [0, 1], [1, 0]);
  const stop = new AbortController();
  const onResult = vi.fn(async () => stop.abort());
  const result = await keepProjectMethodResults('method-job', [0, 1], { ...s.ports, prepareKeep }, onResult, 'ready-only', stop.signal);
  expect(result[0]).toBeUndefined();
  expect(result[1]).toBe('kept');
  expect(onResult.mock.calls).toEqual([[1, 'kept', 1]]);
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(original.documents[0]);
  expect((await s.database.loadItemWithJob('method-job', 0)).item?.methodKeep).toBeUndefined();
});

it('prepares the next closed photo during a commit and leaves its journal untouched on Stop', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, prepareKeep } = await detachedPreparation(s, [0, 1]);
  const stop = new AbortController();
  let secondReady!: () => void;
  const secondPrepared = new Promise<void>(resolve => { secondReady = resolve; });
  const prepare: NonNullable<ProjectMethodKeepPorts['prepareKeep']> = (...args) => ({ ...prepareKeep(...args)!, lookahead: 2 });
  const publishPrepared: NonNullable<ProjectMethodKeepPorts['publishPrepared']> = (request, project, prepared, start, enter) => {
    if (prepared.ordinal === 1) secondReady();
    return s.ports.publishPrepared(request, project, prepared, start, enter);
  };
  const write = s.database.writeMethodKeepJournal.bind(s.database);
  const intents = vi.spyOn(s.database, 'writeMethodKeepJournal').mockImplementation(async (...args) => {
    if (args[1] === 0 && args[3].state === 'intent') {
      await secondPrepared;
      expect((await s.database.loadItemWithJob('method-job', 1)).item?.methodKeep).toBeUndefined();
    }
    return write(...args);
  });
  const result = await keepProjectMethodResults('method-job', [0, 1], { ...s.ports, prepareKeep: prepare, publishPrepared }, undefined,
    'ready-only', stop.signal, done => { if (done === 1) stop.abort(); });
  expect(result).toEqual(['kept']);
  expect(intents.mock.calls.map(([, ordinal, , journal]) => [ordinal, journal.state])).toEqual([[0, 'intent']]);
  expect((await loadProject(s.project.id))?.documents[1]).toEqual(original.documents[1]);
  expect((await s.database.loadItemWithJob('method-job', 1)).item?.methodKeep).toBeUndefined();
});

it('stages a later snapshot before publication and discards it when Stop leaves that photo untried', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, bundles } = await detachedPreparation(s, [0, 1]);
  const unchangedHistory = useEditorStore.getState().history;
  const stop = new AbortController();
  const staged = bundles.map(bundle => stageProjectMethodSnapshot(bundle.snapshot, async () => null));
  const save = vi.spyOn(snapshots, 'savePreparedProjectDocumentSnapshot');
  const prepareKeep: NonNullable<ProjectMethodKeepPorts['prepareKeep']> = () => ({
    async takeNext() {
      await Promise.all(staged.map(snapshot => snapshot.capacity));
      await Promise.all(save.mock.results.map(result => result.value));
      expect((await loadTileMaintenanceRecords()).filter(row => row.phase === 'provisioning')).toHaveLength(2);
      expect(await loadProject(s.project.id)).toEqual(original);
      return { index: 0, result: { ...bundles[0]!, staged: staged[0] } };
    },
    async dispose() { await Promise.all(staged.map(snapshot => snapshot.discard())); },
  });
  const database = new IndexedDbTileStore({ databaseName: snapshots.PROJECT_SNAPSHOT_TILE_DATABASE });
  const result = await keepProjectMethodResults('method-job', [0, 1], { ...s.ports, prepareKeep }, undefined,
    'ready-only', stop.signal, done => { if (done === 1) stop.abort(); });
  expect(result).toEqual(['kept']);
  const project = (await loadProject(s.project.id))!;
  expect(project.documents[1]).toEqual(original.documents[1]);
  expect((await s.database.loadItemWithJob('method-job', 1)).item?.methodKeep).toBeUndefined();
  const published = project.documents[0]!.source;
  expect(published.kind).toBe('snapshot');
  if (published.kind !== 'snapshot') throw new Error('Keep needs an editable snapshot');
  expect((await database.loadDocuments()).map(tile => tile.documentId).sort()).toEqual(['head-0', published.tileDocumentId].sort());
  expect((await loadTileMaintenanceRecords()).some(row => !['head-0', published.tileDocumentId].includes(row.tileDocumentId))).toBe(false);
  expect(useEditorStore.getState().history).toBe(unchangedHistory);
  save.mockRestore();
});

it('recovers a kept head and leaves an unlinked staged photo intact after a lost bulk acknowledgement', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, bundles, prepareKeep } = await detachedPreparation(s, [0, 1]);
  const orphan = await stageProjectMethodSnapshot(bundles[1]!.snapshot, async () => null).take();
  expect(orphan).not.toBeNull();
  const stopped = new AbortController();
  const pending = { operationId: crypto.randomUUID(), state: 'intent', retryFrom: null } as const;
  const library = await import('@/lib/library/libraryDb');
  const mutate = library.mutateProjectTileReferences;
  const loseSettlement = vi.spyOn(library, 'mutateProjectTileReferences').mockImplementationOnce(async (...args) => {
    expect((await mutate(...args)).status).toBe('changed');
    // The next photo crossed the intent boundary before the process could record its publication.
    expect((await s.database.writeMethodKeepJournal('method-job', 1, null, pending)).status).toBe('updated');
    stopped.abort();
    throw new Error('Lost the Library acknowledgement after commit');
  });
  try {
    expect(await keepProjectMethodResults('method-job', [0, 1], { ...s.ports, prepareKeep }, undefined, 'ready-only',
      stopped.signal, () => stopped.abort())).toEqual(['uncertain']);
    const reopened = { ...s.ports, database: new AutomationJobsDatabase({ indexedDb: s.indexedDb, databaseName: s.databaseName }) };
    const reloaded = (await loadProject(s.project.id))!;
    const published = reloaded.documents[0]!.source;
    expect(published.kind).toBe('snapshot');
    if (published.kind !== 'snapshot') throw new Error('Keep needs an editable snapshot');
    expect((await snapshots.loadProjectDocumentSnapshotHeader(published.tileDocumentId))?.fidelity).toBe('editable');
    expect(reloaded.documents[0]!.versions).toEqual([expect.objectContaining({ tileDocumentId: 'head-0' })]);
    expect(reloaded.documents[1]).toEqual(original.documents[1]);
    expect((await reopened.database.loadItemWithJob('method-job', 1)).item?.methodKeep).toEqual(pending);
    expect(await reconcileProjectMethodKeep('method-job', 0, reopened, 'review')).toBe('kept');
    expect(await reconcileProjectMethodKeep('method-job', 1, reopened, 'review')).toBe('prepared');
    expect((await reopened.database.loadItemWithJob('method-job', 1)).item?.methodKeep).toBeUndefined();
    expect((await loadTileMaintenanceRecords()).find(row => row.tileDocumentId === orphan!.result.tileDocumentId)?.phase).toBe('provisioning');
    expect(await loadProject(s.project.id)).toEqual(reloaded);
  } finally {
    loseSettlement.mockRestore();
  }
});

it('refuses a staged snapshot whose provisioning reservation is lost before the Library commit', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, bundles } = await detachedPreparation(s);
  const staged = stageProjectMethodSnapshot(bundles[0]!.snapshot, async () => null);
  const jobRevision = (await s.database.load('method-job')).job!.updatedAt;
  const prepareKeep: NonNullable<ProjectMethodKeepPorts['prepareKeep']> = () => ({
    async takeNext() { return { index: 0, result: { ...bundles[0]!, staged } }; },
    dispose: staged.discard,
  });
  const write = s.database.writeMethodKeepJournal.bind(s.database);
  vi.spyOn(s.database, 'writeMethodKeepJournal').mockImplementationOnce(async (...args) => {
    const data = args[6]!;
    const recorded = await write(...args);
    expect(recorded.status).toBe('updated');
    expect((await s.database.load('method-job')).job?.updatedAt).toBe(jobRevision);
    expect(await s.database.readMethodPublicationData(data.operationId)).toEqual(data);
    const reservation = (await loadTileMaintenanceRecords()).find(row => row.tileDocumentId === data.nextTileDocumentId);
    expect(reservation?.phase).toBe('provisioning');
    expect(await cancelFreshTileProvisioningV1(data.nextTileDocumentId, reservation!.fence)).toBe(true);
    // Repair has reclaimed the bytes, so the still-stale receipt must refuse attachment.
    const tiles = new IndexedDbTileStore({ databaseName: snapshots.PROJECT_SNAPSHOT_TILE_DATABASE });
    await tiles.deleteDocument(data.nextTileDocumentId);
    return recorded;
  });
  expect(await keepProjectMethodResults('method-job', [0], { ...s.ports, prepareKeep })).toEqual(['not-kept']);
  expect(await loadProject(s.project.id)).toEqual(original);
  expect((await s.database.loadItemWithJob('method-job', 0)).item?.methodKeep).toBeUndefined();
});

it('writes neither the staged intent nor its recovery marker when the marker is bound to a different photo', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, bundles } = await detachedPreparation(s);
  const staged = stageProjectMethodSnapshot(bundles[0]!.snapshot, async () => null);
  const prepareKeep = () => ({
    async takeNext() { return { index: 0, result: { ...bundles[0]!, staged } }; },
    dispose: staged.discard,
  });
  const write = s.database.writeMethodKeepJournal.bind(s.database);
  vi.spyOn(s.database, 'writeMethodKeepJournal').mockImplementationOnce((job, ordinal, expected, journal, undoTarget, digest, marker) => {
    expect(marker).toBeDefined();
    return write(job, ordinal, expected, journal, undoTarget, digest, { ...marker!, priorRef: { ...marker!.priorRef, id: 'other-photo' } });
  });
  expect(await keepProjectMethodResults('method-job', [0], { ...s.ports, prepareKeep })).toEqual(['uncertain']);
  const attempted = vi.mocked(s.database.writeMethodKeepJournal).mock.calls[0]![3];
  expect(await s.database.readMethodPublicationData(attempted.operationId)).toBeNull();
  expect((await s.database.loadItemWithJob('method-job', 0)).item?.methodKeep).toBeUndefined();
  expect(await loadProject(s.project.id)).toEqual(original);
});

it.each(['intent', 'marker'] as const)('rolls back both staged Jobs records when the %s write runs out of storage', async part => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, bundles } = await detachedPreparation(s);
  const staged = stageProjectMethodSnapshot(bundles[0]!.snapshot, async () => null);
  const prepareKeep = () => ({
    async takeNext() { return { index: 0, result: { ...bundles[0]!, staged } }; },
    dispose: staged.discard,
  });
  const onStorageRefusal = vi.fn();
  const operation = part === 'intent' ? 'put' : 'add';
  const store = part === 'intent' ? AUTOMATION_JOB_ITEMS_STORE : AUTOMATION_METHOD_PUBLICATIONS_STORE;
  const write = IDBObjectStore.prototype[operation];
  const journal = vi.spyOn(s.database, 'writeMethodKeepJournal');
  const before = useEditorStore.getState();
  const quota = vi.spyOn(IDBObjectStore.prototype, operation).mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === store) throw new DOMException('Injected quota refusal.', 'QuotaExceededError');
    return write.apply(this, args);
  });
  try {
    expect(await keepProjectMethodResults('method-job', [0], { ...s.ports, prepareKeep, onStorageRefusal })).toEqual(['keep-storage']);
  } finally { quota.mockRestore(); }
  expect(onStorageRefusal).toHaveBeenCalledExactlyOnceWith(0, expect.stringContaining('Storage is full'));
  expect(await s.database.readMethodPublicationData(journal.mock.calls[0]![3].operationId)).toBeNull();
  expect((await s.database.loadItemWithJob('method-job', 0)).item?.methodKeep).toBeUndefined();
  expect(await loadProject(s.project.id)).toEqual(original);
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
});

it('does not try publication if Stop arrives while the publisher waits for a worker', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, bundles } = await detachedPreparation(s);
  const stop = new AbortController();
  const publishPrepared = vi.spyOn(s.ports, 'publishPrepared');
  const prepareKeep = () => ({
    async takeNext() {
      stop.abort();
      return { index: 0, result: bundles[0]! };
    },
    dispose: vi.fn(),
  });
  expect(await keepProjectMethodResults('method-job', [0], { ...s.ports, prepareKeep }, undefined, 'ready-only', stop.signal)).toEqual([]);
  expect(publishPrepared).not.toHaveBeenCalled();
  expect(await loadProject(s.project.id)).toEqual(original);
});

it('refuses publication when the prepared photo is renamed after the marker is written', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, prepareKeep } = await detachedPreparation(s);
  const write = s.database.writeMethodPublicationData.bind(s.database);
  vi.spyOn(s.database, 'writeMethodPublicationData').mockImplementationOnce(async data => {
    const written = await write(data);
    await mutateProject(s.project.id, current => ({
      ...current, documents: current.documents.map(ref => ref.id === data.priorRef.id ? { ...ref, title: 'Renamed during Keep' } : ref),
    }), 'not-the-person');
    return written;
  });
  expect(await keepProjectMethodResults('method-job', [0], { ...s.ports, prepareKeep })).toEqual(['not-kept']);
  expect((await loadProject(s.project.id))?.documents[0]).toEqual({ ...original.documents[0], title: 'Renamed during Keep' });
  expect((await s.database.loadItemWithJob('method-job', 0)).item?.methodKeep).toBeUndefined();
  expect(await snapshots.loadProjectDocumentComposite('head-0')).toBeTruthy();
});

it('uses live History when a prepared photo opens before its turn', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { bundles } = await detachedPreparation(s);
  const prepareKeep = () => ({
    async takeNext() { s.setOpen(true); return { index: 0, result: bundles[0]! }; },
    dispose: () => undefined,
  });
  expect(await keepProjectMethodResults('method-job', [0], { ...s.ports, prepareKeep })).toEqual(['kept']);
  expect(s.captureSnapshot).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect(useEditorStore.getState().document).toBe(s.before);
});

it('discards prepared Keep work when a peer claims the paused job before commit', async () => {
  const s = await setup(false, true, true);
  s.setOpen(false);
  const { original, bundles } = await detachedPreparation(s);
  const publishPrepared = vi.spyOn(s.ports, 'publishPrepared');
  const write = vi.spyOn(s.database, 'writeMethodKeepJournal');
  const prepareKeep = () => ({
    async takeNext() {
      expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
      expect(await s.database.claim('method-job', 'peer', 12_000)).toMatchObject({ status: 'claimed' });
      return { index: 0, result: bundles[0]! };
    },
    dispose: () => undefined,
  });
  expect(await keepProjectMethodResults('method-job', [0], { ...s.ports, prepareKeep })).toEqual(['unavailable']);
  expect(publishPrepared).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(await loadProject(s.project.id)).toEqual(original);
  expect((await s.database.loadItemWithJob('method-job', 0)).item?.methodKeep).toBeUndefined();
});

it.each(['same file', 'changed bytes', 'lost original reservation'] as const)(
  'attaches a staged linked photo only with the same bytes and both reservations (%s)', async scenario => {
  const s = await setup(true);
  s.setOpen(false);
  const { original, bundles } = await detachedPreparation(s);
  const source = s.sources[0]!;
  const bytes = new Uint8Array(source.rgba);
  const file = new File([bytes], 'photo.png', { lastModified: 1234 });
  const modified = bytes.slice();
  modified[0] ^= 0xff;
  const latestFile = new File([scenario === 'changed bytes' ? modified : bytes], file.name, { lastModified: file.lastModified });
  const originalArchive = snapshots.prepareProjectDocumentSnapshot({ document: s.before,
    composite: { width: source.width, height: source.height, data: bytes }, fidelity: 'editable',
    readLayerPixels: () => ({ width: source.width, height: source.height, data: bytes }) }, new Set());
  const staged = stageProjectMethodSnapshot(bundles[0]!.snapshot, async () => null, undefined, originalArchive);
  const prepareKeep = () => ({
    async takeNext() { return { index: 0, result: { ...bundles[0]!, originalSnapshot: originalArchive, staged } }; },
    dispose: staged.discard,
  });
  if (scenario === 'lost original reservation') {
    const write = s.database.writeMethodKeepJournal.bind(s.database);
    vi.spyOn(s.database, 'writeMethodKeepJournal').mockImplementationOnce(async (...args) => {
      const data = args[6]!;
      const recorded = await write(...args);
      expect(data.priorRef.source.kind).toBe('snapshot');
      if (data.priorRef.source.kind !== 'snapshot') throw new Error('Keep needs an original archive');
      const archiveId = data.priorRef.source.tileDocumentId;
      const reservation = (await loadTileMaintenanceRecords()).find(row => row.tileDocumentId === archiveId);
      expect(await cancelFreshTileProvisioningV1(archiveId, reservation!.fence)).toBe(true);
      const tiles = new IndexedDbTileStore({ databaseName: snapshots.PROJECT_SNAPSHOT_TILE_DATABASE });
      await tiles.deleteDocument(archiveId);
      return recorded;
    });
  }
  const getProject = async () => {
    const project = await loadProject(s.project.id);
    const ref = project?.documents[0];
    if (ref?.source.kind === 'handle') {
      Object.defineProperties(ref.source.handle, {
        getFile: { value: async () => latestFile },
        isSameEntry: { value: async () => true },
      });
    }
    return project;
  };
  const publishPrepared: NonNullable<ProjectMethodKeepPorts['publishPrepared']> = (request, ...args) => {
    const witness = { ...projectMethodSource(request.target), revision: `file:${file.lastModified}:${file.size}` };
    return s.ports.publishPrepared({ ...request, target: { ...request.target, sourceJson: JSON.stringify(witness) } }, ...args);
  };
  const editor = useEditorStore.getState();
  expect(await keepProjectMethodResults('method-job', [0], { ...s.ports, getProject, prepareKeep, publishPrepared }))
    .toEqual([scenario === 'same file' ? 'kept' : scenario === 'changed bytes' ? 'stale-source' : 'not-kept']);
  expect(s.captureSnapshot).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(editor.document);
  expect(useEditorStore.getState().history).toBe(editor.history);
  const after = (await loadProject(s.project.id))!;
  if (scenario !== 'same file') {
    expect(after).toEqual(original);
    expect((await s.database.loadItemWithJob('method-job', 0)).item?.methodKeep).toBeUndefined();
    const tiles = new IndexedDbTileStore({ databaseName: snapshots.PROJECT_SNAPSHOT_TILE_DATABASE });
    expect(await tiles.loadDocuments()).toEqual([]);
  } else {
    const archived = after.documents[0]?.versions?.[0];
    expect(archived).toBeTruthy();
    expect((await snapshots.loadProjectDocumentComposite(archived!.tileDocumentId))?.data).toEqual(bytes);
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
    expect((await loadProject(s.project.id))!.documents[0]).toEqual(original.documents[0]);
  }
});

it('does not save a prepared snapshot when the Jobs journal refuses its intent', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const { original, prepareKeep } = await detachedPreparation(s);
  const save = vi.spyOn(snapshots, 'savePreparedProjectDocumentSnapshot');
  vi.spyOn(s.database, 'writeMethodKeepJournal').mockResolvedValueOnce({ status: 'invalid-transition' });
  try {
    expect(await keepProjectMethodResults('method-job', [0], { ...s.ports, prepareKeep })).toEqual(['uncertain']);
    expect(save).not.toHaveBeenCalled();
    expect(await loadProject(s.project.id)).toEqual(original);
  } finally { save.mockRestore(); }
});

it('does not publish a photo or write History when the Keep intent is refused', async () => {
  const s = await setup();
  const stored = await loadProject(s.project.id);
  vi.spyOn(s.database, 'writeMethodKeepJournal').mockResolvedValueOnce({ status: 'invalid-transition' });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  expect(s.captureSnapshot).not.toHaveBeenCalled();
  expect(await loadProject(s.project.id)).toEqual(stored);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

it.each([false, true])('defers only the committed transient project view (transient=%s)', async transient => {
  const s = await setup();
  if (transient) s.setTransient();
  const enqueue = vi.fn();
  const ports = { ...s.ports, publish: ((request, start) => s.ports.publish(request, start, enqueue)) satisfies typeof s.ports.publish };
  expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual(['kept']);
  const project = (await loadProject(s.project.id))!;
  expect(project.documents[0]!.versions).toHaveLength(1);
  expect(s.onProjectChanged).toHaveBeenCalledExactlyOnceWith(project, useEditorStore.getState().document,
    s.project.documents[0]!.id, 'capture', transient ? enqueue : undefined);
});

it('keeps the same candidate again and restores the original bytes, versions and thumbnail after both Undos', async () => {
  const s = await setup(false, true);
  const original = (await loadProject(s.project.id))!.documents[0]!;
  const thumbnail = await libraryThumbnailDataUrl(original.thumbnail);
  const resource = () => loadProjectDocumentSnapshotResource('head-0', PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
  const bytes = (await resource())!.data;
  const candidate = await s.database.readMethodCandidate('method-job', 0);
  const operations = new Set<string>();
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
    const kept = (await loadProject(s.project.id))!.documents[0]!;
    expect(kept.versions).toHaveLength((original.versions?.length ?? 0) + 1);
    expect(await libraryThumbnailDataUrl(kept.thumbnail)).not.toEqual(thumbnail);
    operations.add(kept.versions!.at(-1)!.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
    const restored = (await loadProject(s.project.id))!.documents[0]!;
    expect({ ...restored, thumbnail: await libraryThumbnailDataUrl(restored.thumbnail) }).toEqual({ ...original, thumbnail });
    expect((await resource())!.data).toEqual(bytes);
    expect(useEditorStore.getState().document).toBe(s.before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  }
  expect(operations.size).toBe(2);
  expect(await s.database.readMethodCandidate('method-job', 0)).toEqual(candidate);
});

it('keeps again when an existing undone row still has its ordinal-keyed publication receipt', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const [kept] = (await s.database.listItems('method-job')).items;
  const operationId = kept!.methodKeep!.operationId;
  const current = (await s.database.readMethodPublicationData(operationId))!;
  const legacy = { ...current, id: 'publication:method-job:0' };
  // The original receipt hashes sorted object keys, including keys in the prior row.
  const keys = (value: unknown): string[] => value && typeof value === 'object'
    ? Object.entries(value).flatMap(([key, child]) => [key, ...keys(child)]) : [];
  const digest = await sha256Text(JSON.stringify(legacy, [...new Set(keys(legacy))].sort((a, b) => a.localeCompare(b))));
  await new Promise<void>((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(AUTOMATION_METHOD_PUBLICATIONS_STORE, 'readwrite');
      const store = tx.objectStore(AUTOMATION_METHOD_PUBLICATIONS_STORE);
      store.delete(current.id);
      store.add({ ...legacy, digest });
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => { open.result.close(); reject(tx.error); };
    };
  });
  expect(await s.database.readMethodPublicationData(operationId)).toEqual(legacy);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect(await s.database.readMethodPublicationData(operationId)).toEqual(legacy);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
});

it.each(['head', 'revision', 'digest', 'live edit'] as const)('refuses a changed %s before writing a second Keep intent', async change => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  if (change === 'digest') s.publication.readSource.mockResolvedValue({ ...s.sources[0]!, originalByteDigest: 'a'.repeat(64) });
  else if (change === 'live edit') {
    useEditorStore.getState().commitDocumentChange('Person edit', s.before, { ...s.before, name: 'Edited' });
  } else {
    await mutateProjectTileReferences(s.project.id, project => ({ ...project, documents: project.documents.map((ref, i) => i ? ref
      : change === 'head' ? { ...ref, source: { kind: 'snapshot', tileDocumentId: 'another-look', fidelity: 'editable' } }
        : { ...ref, revisionAtAdd: 99 }) }), 'version-eviction');
  }
  const before = await loadProject(s.project.id);
  const history = useEditorStore.getState().history;
  const write = vi.spyOn(s.database, 'writeMethodKeepJournal');
  try {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['stale-source']);
    expect(write).not.toHaveBeenCalled();
    expect(s.captureSnapshot).toHaveBeenCalledTimes(1);
    expect(await loadProject(s.project.id)).toEqual(before);
    expect(useEditorStore.getState().history).toBe(history);
  } finally { write.mockRestore(); }
});

it('restores the undone journal, Library row and live Redo when a second Keep write aborts', async () => {
  const s = await setup(false, true);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const items = await s.database.listItems('method-job');
  const original = await loadProject(s.project.id);
  const redo = useEditorStore.getState().history.redoStack.slice();
  const abort = abortProjectWrite(undefined, s.project.id);
  try {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['not-kept']);
  } finally { abort.mockRestore(); }
  expect(await s.database.listItems('method-job')).toEqual(items);
  expect(await loadProject(s.project.id)).toEqual(original);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect(useEditorStore.getState().history.redoStack).toEqual(redo);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
});

it('keeps within mocked large-photo capacity and undoes to the exact stored original after a failed write and retry', async () => {
  const s = await setup(false, true);
  const original = (await loadProject(s.project.id))!.documents[0]!;
  const resource = () => loadProjectDocumentSnapshotResource('head-0', PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
  const beforePixels = (await resource())!.data;
  const record = (await s.database.readMethodCandidate('method-job', 0))!;
  const candidate = { ...record.candidate, shadowAlpha: new Uint8Array(record.candidate.mask.length).fill(10) };
  const readCandidate = vi.spyOn(s.database, 'readMethodCandidate').mockResolvedValue({ ...record, candidate });
  const fullShadow = (document: typeof s.before) =>
    document.layers.find(layer => layer.name === COPY.shadow)?.sourceSize.w === s.before.width;
  const resident = vi.spyOn(snapshots, 'estimateProjectSnapshotBytes').mockImplementation(document =>
    snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES + (fullShadow(document) ? 1 : -1));
  const staged: string[] = [];
  s.captureSnapshot.mockImplementation(async document => {
    if (fullShadow(document)) throw new snapshots.ProjectSnapshotCapacityError('The full-size shadow does not fit.');
    const composite = { width: document.width, height: document.height, data: candidate.preview.rgba };
    const solid = (width: number, height: number) => ({ width, height, data: new Uint8Array(width * height * 4).fill(255) });
    const id = crypto.randomUUID();
    const saved = await saveProjectDocumentSnapshotAtIdV1({ document, composite, fidelity: 'editable',
      readLayerPixels: layer => solid(layer.sourceSize.w, layer.sourceSize.h),
      readMaskPixels: layer => solid(layer.sourceSize.w, layer.sourceSize.h) }, id);
    staged.push(id);
    return saved;
  });
  try {
    const abort = abortProjectWrite(undefined, s.project.id);
    try {
      expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['not-kept']);
    } finally { abort.mockRestore(); }
    expect(staged).toHaveLength(1);
    expect(await loadProjectDocumentSnapshotResource(staged[0]!, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID)).toBeNull();
    expect((await loadProject(s.project.id))!.documents[0]).toEqual(original);
    expect((await resource())!.data).toEqual(beforePixels);
    expect(useEditorStore.getState().document).toBe(s.before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const kept = (await loadProject(s.project.id))!.documents[0]!;
    expect(kept.source).toMatchObject({ tileDocumentId: staged[1], fidelity: 'editable' });
    expect(kept.versions).toMatchObject([{ tileDocumentId: 'head-0' }]);
    expect(kept.thumbnail).not.toEqual(original.thumbnail);
    expect(s.captureSnapshot).toHaveBeenCalledTimes(2);
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
    const restored = (await loadProject(s.project.id))!.documents[0]!;
    expect(await libraryThumbnailDataUrl(restored.thumbnail)).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect({ ...restored, thumbnail: original.thumbnail }).toEqual(original);
    expect((await resource())!.data).toEqual(beforePixels);
    expect(useEditorStore.getState().document).toBe(s.before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  } finally { resident.mockRestore(); readCandidate.mockRestore(); }
});
it('refuses a head changed during capture and compensates only its own History command', async () => {
  const s = await setup();
  s.captureSnapshot.mockImplementationOnce(async () => {
    await mutateProject(s.project.id, project => ({ ...project, updatedAt: project.updatedAt + 1,
      documents: project.documents.map((ref, i) => i === 0 ? { ...ref, revisionAtAdd: 2 } : ref) }), 'not-the-person');
    return { tileDocumentId: 'new-candidate', estimatedBytes: 1000, fidelity: 'editable' as const };
  });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['not-kept']);
  expect((await loadProject(s.project.id))!.documents[0]!.source).toEqual(s.project.documents[0]!.source);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(0);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});
it('does not restore over a later document command or erase later project metadata', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const document = useEditorStore.getState().document!;
  useEditorStore.getState().commitDocumentChange('Later edit', document, { ...document, name: 'Later name' });
  const journal = vi.spyOn(s.database, 'writeMethodKeepJournal');
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('edited');
  expect(journal).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document?.name).toBe('Later name');
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
  useEditorStore.getState().undo();
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
});
it.each([false, true])('undoes a Keep after a layer was hidden, and leaves the layer hidden (first write aborts: %s)', async aborts => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const layerId = s.before.layers[0]!.id;
  const visible = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)?.visible;
  const shown = visible()!;
  useEditorStore.getState().setLayerVisibility(layerId, !shown, false);
  const hidden = useEditorStore.getState();
  if (aborts) {
    const abort = abortProjectWrite();
    try {
      expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('storage-refused');
    } finally { abort.mockRestore(); }
    expect(useEditorStore.getState().document).toBe(hidden.document);
    expect(useEditorStore.getState().history).toBe(hidden.history);
  }
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect(visible()).toBe(!shown);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect({ ...useEditorStore.getState().document!, revision: 0, layers: [] }).toEqual({ ...s.before, revision: 0, layers: [] });
  expect(useEditorStore.getState().document!.layers.map(layer => layer.id)).toEqual(s.before.layers.map(layer => layer.id));
  expect((await loadProject(s.project.id))!.documents[0]!.source).toEqual(s.project.documents[0]!.source);
});
it('keeps the photo and restores the same History command if the Undo write aborts', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = (await loadProject(s.project.id))!.documents[0];
  const editorBefore = useEditorStore.getState();
  let undoneBeforeWrite = false;
  const abort = abortProjectWrite(() => { undoneBeforeWrite = useEditorStore.getState().document === s.before; });
  try {
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('storage-refused');
  } finally { abort.mockRestore(); }
  expect(undoneBeforeWrite).toBe(true);
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(kept);
  expect(useEditorStore.getState().document).toEqual(editorBefore.document);
  expect(useEditorStore.getState().history.undoStack).toEqual(editorBefore.history.undoStack);
  expect((await s.database.listItems('method-job')).items[0]?.methodKeep?.state).toBe('kept');
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
});
it('reports the kept Library state if the editor cannot restore the kept rendering after an aborted Undo', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = (await loadProject(s.project.id))!.documents[0];
  const abort = abortProjectWrite();
  s.uploadAndVerifyPixelsToLayerChecked.mockReturnValueOnce(false);
  try {
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('editor-check');
  } finally { abort.mockRestore(); }
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(kept);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect((await s.database.listItems('method-job')).items[0]?.methodKeep?.state).toBe('kept');
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('editor-check');
  useEditorStore.getState().redo();
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
});

it('leaves the journal and History alone if switching to the background photo fails, then allows retry', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = useEditorStore.getState();
  s.setBackground({ document: kept.document!, history: kept.history });
  useEditorStore.setState({ document: createDocument({ name: 'Other photo', width: 8, height: 8 }), history: initial.history });
  s.setActive(false);
  const write = vi.spyOn(s.database, 'writeMethodKeepJournal');
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('editor-busy');
  expect(write).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document?.name).toBe('Other photo');
  expect((await s.database.listItems('method-job')).items[0]?.methodKeep?.state).toBe('kept');
  s.setActive(true);
  s.setBackground(null);
  useEditorStore.setState({ document: kept.document, history: kept.history });
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
});

it('identifies a reopened photo before checking its revision', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  useEditorStore.getState().setDocument(createDocument({ name: 'Reopened photo', width: 8, height: 8 }));
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('close-editor');
});

it('refuses to restore if a different tab becomes active before the Undo transaction', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = useEditorStore.getState();
  const library = await import('@/lib/library/libraryDb');
  const mutate = library.mutateProjectTileReferences;
  const other = createDocument({ name: 'Other photo', width: 8, height: 8 });
  const pending = vi.spyOn(library, 'mutateProjectTileReferences').mockImplementationOnce((id, transform, ...rest) =>
    mutate(id, project => {
      s.setBackground({ document: kept.document!, history: kept.history });
      // Substitute an active tab just for the transaction's admission check.
      useEditorStore.setState({ document: other });
      try { return transform(project); }
      finally { useEditorStore.setState({ document: kept.document }); s.setBackground(null); }
    }, ...rest));
  try {
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('editor-busy');
    expect((await s.database.listItems('method-job')).items[0]?.methodKeep?.state).toBe('kept');
    expect(useEditorStore.getState().history).toBe(kept.history);
  } finally { pending.mockRestore(); }
});

it('refuses Keep and Undo before touching History while Ask holds a permissive lease', async () => {
  const s = await setup();
  const acquire = () => useEditorStore.getState().acquireDocumentIsolation(s.before.id, { mode: 'permissive' });
  const release = (token: ReturnType<typeof acquire>) => useEditorStore.getState().releaseDocumentIsolation(token, () => true);
  const beforeKeep = acquire();
  try {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['editor-busy']);
    expect(s.uploadAndVerifyPixelsToLayerChecked).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(s.before);
  } finally { release(beforeKeep); }
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = useEditorStore.getState();
  const beforeUndo = acquire();
  try {
    const journal = vi.spyOn(s.database, 'writeMethodKeepJournal');
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('editor-busy');
    expect(journal).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(kept.document);
    expect(useEditorStore.getState().history).toBe(kept.history);
  } finally { release(beforeUndo); }
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
});

it('fences an edit inside the Undo transaction and restores the saved original', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const library = await import('@/lib/library/libraryDb');
  const mutate = library.mutateProjectTileReferences;
  const attemptEdit = vi.fn((expected: typeof s.before) => {
    const editor = useEditorStore.getState();
    expect(editor.document).toBe(expected);
    expect(() => editor.commitDocumentChange('Later edit', expected, { ...expected, name: 'Later name' })).toThrow();
  });
  const kept = useEditorStore.getState().document!;
  const write = vi.spyOn(library, 'mutateProjectTileReferences').mockImplementationOnce((id, transform, ...rest) =>
    mutate(id, project => {
      attemptEdit(kept);
      const result = transform(project);
      attemptEdit(s.before);
      return result;
    }, ...rest));
  try {
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  } finally { write.mockRestore(); }
  expect(attemptEdit.mock.calls.map(([doc]) => doc)).toEqual([kept, s.before]);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
});

it.each(['rejects', 'refuses'] as const)('reports and reconciles a rollback that %s without replaying Undo', async failure => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = useEditorStore.getState().document;
  const write = s.database.writeMethodKeepJournal.bind(s.database);
  const journal = vi.spyOn(s.database, 'writeMethodKeepJournal').mockImplementation(async (...args) => {
    if (args[2]?.state === 'undo-intent' && args[3].state === 'kept') {
      if (failure === 'rejects') throw new Error('Journal write failed');
      return { status: 'invalid-transition' };
    }
    return write(...args);
  });
  const abort = abortProjectWrite();
  try {
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('journal-check');
  } finally { abort.mockRestore(); journal.mockRestore(); }
  const compensated = useEditorStore.getState().document;
  expect(compensated).toEqual(kept);
  const [item] = (await s.database.listItems('method-job')).items;
  expect(item?.methodKeep?.state).toBe('undo-intent');
  expect(await reconcileProjectMethodUndo('method-job', item!, s.ports)).toBe('kept');
  expect(useEditorStore.getState().document).toBe(compensated);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
});

it('recovers a committed Undo without a Jobs acknowledgement after the photo changes again', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const ports = { ...s.ports, async undo(...args: Parameters<ProjectMethodKeepPorts['undo']>) {
    expect(await s.ports.undo(...args)).toBe(true);
    throw new Error('Lost the acknowledgement after Undo');
  } };
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('uncertain');
  await mutateProject(s.project.id, project => ({ ...project, documents: project.documents.map((ref, i) => i ? ref : { ...ref, revisionAtAdd: 999 }) }), 'not-the-person');
  const reopened = new AutomationJobsDatabase({ indexedDb: s.indexedDb, databaseName: s.databaseName });
  expect((await reopened.listItems('method-job')).items[0]?.methodKeep?.state).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]!.revisionAtAdd).toBe(999);
  expect(useEditorStore.getState().document).toBe(s.before);
});

it.each(['new marks', 'failed marks'] as const)('withdraws a previously undone draft on Resume with %s', async marks => {
  const s = await setup(false, false, true);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
  const claim = await s.database.claim('method-job', 'next worker', 12_000);
  if (claim.status !== 'claimed') throw new Error('Could not resume the paused Look.');
  expect((await s.database.listItemsSince('method-job', 0, 1)).items[0]?.methodKeep?.state).toBe('undone');
  const changed = marks === 'new marks'
    ? await s.database.recordProjectMethodMarkLearning('method-job', claim.fence, {
      status: 'ok', photoSetDigest: 'a'.repeat(64), markSetDigest: 'b'.repeat(64),
    }, true)
    : await s.database.failProjectMethodMarkLearning('method-job', claim.fence, 'a'.repeat(64), 'Mark scan failed',
      COPY.markCheckFailed, JSON.stringify({ failures: ['mark-check-failed'] }));
  expect(changed.status).toBe('updated');
  expect(await s.database.readMethodCandidate('method-job', 0)).toBeNull();
  const item = (await s.database.listItems('method-job')).items[0];
  expect(item).toMatchObject({ status: marks === 'new marks' ? 'pending' : 'skipped' });
  expect(item?.methodKeep).toBeUndefined();
  expect((await loadProject(s.project.id))?.documents[0]).toEqual(s.project.documents[0]);
});

it('withdraws the live Keep and its intent after a confirmed Library write failure', async () => {
  const s = await setup();
  const abort = abortProjectWrite();
  try {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['not-kept']);
  } finally { abort.mockRestore(); }
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
});
it.each([{ ordinals: [0] }, { ordinals: [0, 2] }])('fences the live Keep command during Library writes for $ordinals', async ({ ordinals }) => {
  const s = await setup();
  const library = await import('@/lib/library/libraryDb');
  const mutate = library.mutateProjectTileReferences;
  const pending = vi.spyOn(library, 'mutateProjectTileReferences').mockImplementationOnce(async (...args) => {
    const editor = useEditorStore.getState();
    const current = editor.document!;
    expect(() => editor.commitDocumentChange('Later edit', current, { ...current, name: 'Later name' })).toThrow();
    return mutate(...args);
  });
  try {
    const outcomes = await keepProjectMethodResults('method-job', ordinals, s.ports);
    expect(outcomes[0]).toBe('kept');
    expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  } finally { pending.mockRestore(); }
});
it('does not split the saved photo and live History when a later command lands during Undo', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = (await loadProject(s.project.id))!.documents[0]!;
  const keepCommand = useEditorStore.getState().history.undoStack.at(-1)!;
  const library = await import('@/lib/library/libraryDb');
  const mutate = library.mutateProjectTileReferences;
  const pending = vi.spyOn(library, 'mutateProjectTileReferences').mockImplementationOnce(async (...args) => {
    const result = await mutate(...args);
    // A committed IndexedDB write can finish before the editor consumes its acknowledgement.
    const editor = useEditorStore.getState();
    const current = editor.document!;
    editor.commitDocumentChange('Later edit', current, { ...current, name: 'Later name' });
    return result;
  });

  try {
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
    const editor = useEditorStore.getState();
    expect(editor.document?.name).toBe('Later name');
    const expected = editor.history.undoStack.includes(keepCommand) ? kept : s.project.documents[0];
    expect((await loadProject(s.project.id))!.documents[0]).toEqual(expected);
  } finally {
    pending.mockRestore();
  }
});
it('supports durable project Undo after the editor document is closed', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']); s.setOpen(false);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
});

it('refuses a mismatched live source before committing a command', async () => {
  const s = await setup();
  const before = useEditorStore.getState().document!;
  useEditorStore.setState({ document: { ...before, revision: 2 } });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['not-kept']);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(0);
});

it.each(['hidden RGB', 'visible RGB', 'alpha'] as const)('checks a reopened transparent photo when %s differs', async difference => {
  const s = await setup();
  const source = s.sources[0]!;
  const data = source.rgba.slice();
  const offset = data.findIndex((alpha, i) => i % 4 === 3 && (difference === 'visible RGB' ? alpha > 0 : alpha === 0));
  expect(offset).toBeGreaterThanOrEqual(3);
  data[offset - (difference === 'alpha' ? 0 : 3)]! ^= 1;
  s.readCompositePixelsSrgb.mockReturnValueOnce({ width: source.width, height: source.height, data });
  const allowed = difference === 'hidden RGB';
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual([allowed ? 'kept' : 'not-kept']);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(allowed ? 1 : 0);
  if (allowed) expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
});

it.each([
  ['open and painted on: a save would store the kept picture', 'stored', 'none', 'kept'],
  ['stored one level off, and nothing changed since', 'one off', 'one off', 'kept'],
  ['really edited by one level', 'one off', 'stored', 'not-kept'],
  ['stored two levels off', 'two off', 'two off', 'not-kept'],
  ['stored with another transparency', 'alpha off', 'alpha off', 'not-kept'],
] as const)('checks a photo against its stored layers: %s', async (_name, photo, version, outcome) => {
  const s = await setup();
  const source = s.sources[0]!, size = { width: source.width, height: source.height };
  const visible = source.rgba.findIndex((alpha, i) => i % 4 === 3 && alpha > 1) - 3;
  const picture = (kind: 'stored' | 'one off' | 'two off' | 'alpha off') => {
    const data = source.rgba.slice(), at = visible + (kind === 'alpha off' ? 3 : 0), by = kind === 'stored' ? 0 : kind === 'two off' ? 2 : 1;
    data[at] = data[at]! >= by ? data[at]! - by : data[at]! + by;
    return { ...size, data };
  };
  s.readCompositePixelsSrgb.mockReturnValueOnce(picture('one off'));
  const readStoredPicture = vi.fn(async (_document: unknown, tileDocumentId?: string) =>
    tileDocumentId === undefined ? picture(photo) : version === 'none' ? null : picture(version));
  Object.assign(s.renderer, { readStoredPicture });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual([outcome]);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(outcome === 'kept' ? 1 : 0);
});

it.each([
  ['unchanged since', 0, 'kept'], ['edited since', 1, 'not-kept'],
] as const)('keeps on a photo whose Highlights drew light above white another way when it was saved only if it is %s', async (_name, editedBy, outcome) => {
  const s = await setup();
  const source = s.sources[0]!, size = { width: source.width, height: source.height };
  const visible = source.rgba.findIndex((alpha, i) => i % 4 === 3 && alpha > 1) - 3;
  const drawnNow = (by: number) => { const data = source.rgba.slice(); data[visible] = data[visible]! ^ 64 ^ by; return { ...size, data }; };
  const document = useEditorStore.getState().document!, node = createAdjustmentNode('shadows-highlights');
  useEditorStore.getState().setDocument({ ...document, layers: document.layers.map(layer => ({ ...layer, effects: [{ ...node, params: { ...node.params, highlights: -0.3 } }] })) });
  s.readCompositePixelsSrgb.mockReturnValueOnce(drawnNow(editedBy));
  Object.assign(s.renderer, { readStoredPicture: async (_document: unknown, tileDocumentId?: string) => drawnNow(tileDocumentId === undefined ? editedBy : 0) });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual([outcome]);
});

it.each([true, false])('keeps on a photo saved before small layers were averaged only if its earlier drawing matches (%s)', async matches => {
  const s = await setup();
  const source = s.sources[0]!, size = { width: source.width, height: source.height };
  const changed = source.rgba.slice();
  changed[changed.findIndex((alpha, i) => i % 4 === 3 && alpha > 0) - 3]! ^= 1;
  s.readCompositePixelsSrgb.mockReturnValueOnce({ ...size, data: changed });
  Object.assign(s.renderer, { readEarlierCompositePixelsSrgb: () => ({ ...size, data: matches ? source.rgba.slice() : changed }) });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual([matches ? 'kept' : 'not-kept']);
});

it.each([
  ['before averaging', -1, 'kept'], ['before averaging', 0, 'not-kept'], ['one shade off', -1, 'not-kept'],
] as const)('keeps on a photo with a turned small layer drawn %s for a result made %i ms from the change: %s', async (drawing, age, outcome) => {
  const s = await setup();
  const source = s.sources[0]!, size = { width: source.width, height: source.height };
  const off = source.rgba.slice();
  off[off.findIndex((alpha, i) => i % 4 === 3 && alpha > 0) - 3]! ^= 1;
  s.readCompositePixelsSrgb.mockReturnValueOnce({ ...size, data: off });
  Object.assign(s.renderer, { readEarlierCompositePixelsSrgb: (_document: unknown, beforeAveraging = false) =>
    ({ ...size, data: beforeAveraging && drawing === 'before averaging' ? source.rgba.slice() : off }) });
  const load = s.database.loadItemWithJob.bind(s.database);
  vi.spyOn(s.database, 'loadItemWithJob').mockImplementation(async (...args) => {
    const { job, item } = await load(...args);
    return { job, item: item && { ...item, endedAt: SMALL_LAYERS_AVERAGED_AT + age } };
  });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual([outcome]);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(outcome === 'kept' ? 1 : 0);
});

it('stages a handle-backed project photo without changing it and restores its exact handle after Keep/Undo', async () => {
  const s = await setup(true);
  expect((await loadProject(s.project.id))!.documents[0]!.source.kind).toBe('handle');
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
  expect(useEditorStore.getState().document).toBe(s.before);
});

it('refuses a file whose pixels change during capture before Library publication', async () => {
  const s = await setup(true);
  s.captureSnapshot.mockImplementationOnce(async () => ({ tileDocumentId: 'original-capture', estimatedBytes: 1000, fidelity: 'editable' as const }));
  s.captureSnapshot.mockImplementationOnce(async () => {
    s.sources[0]!.rgba[0] = 99;
    return { tileDocumentId: 'result-capture', estimatedBytes: 1000, fidelity: 'editable' as const };
  });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['not-kept']);
  expect((await loadProject(s.project.id))!.documents[0]!.source.kind).toBe('handle');
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(0);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

it('reconciles committed repeat Keep and Undo after lost acknowledgements without replay', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const ports = { ...s.ports, async publish(...args: Parameters<ProjectMethodKeepPorts['publish']>) {
    await s.ports.publish(...args);
    throw new Error('Lost the acknowledgement after repeat Keep');
  }, async undo(...args: Parameters<ProjectMethodKeepPorts['undo']>) {
    expect(await s.ports.undo(...args)).toBe(true);
    throw new Error('Lost the acknowledgement after repeat Undo');
  } };
  expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual(['uncertain']);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['already-kept']);
  expect(await reconcileProjectMethodKeep('method-job', 0, s.ports)).toBe('kept');
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('uncertain');
  const [item] = (await s.database.listItems('method-job')).items;
  expect(item?.methodKeep?.state).toBe('undone');
  expect(useEditorStore.getState().document).toBe(s.before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

it('reconciles the first Keep on load when the Library write committed before the connection failed', async () => {
  const s = await setup(false, true);
  const library = await import('@/lib/library/libraryDb');
  const mutate = library.mutateProjectTileReferences;
  const write = vi.spyOn(library, 'mutateProjectTileReferences').mockImplementationOnce(async (...args) => {
    const result = await mutate(...args);
    if (result.status !== 'changed') return result;
    throw new Error('Lost the Library acknowledgement after commit');
  });
  try {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
    const kept = await loadProject(s.project.id);
    const row = kept!.documents[0]!;
    expect(row.source).not.toEqual(s.project.documents[0]!.source);
    expect(row.versions).toHaveLength(1);
    const editor = useEditorStore.getState();
    expect(editor.history.undoStack).toHaveLength(1);
    const database = new AutomationJobsDatabase({ indexedDb: s.indexedDb, databaseName: s.databaseName });
    const [interrupted] = (await database.listItems('method-job')).items;
    expect(interrupted!.methodKeep).toMatchObject({ state: 'kept', publication: { versionId: row.versions![0]!.id } });
    expect(await reconcileProjectMethodKeep('method-job', 0, { database, getProject: loadProject }, 'review')).toBe('kept');
    const [recovered] = (await database.listItems('method-job')).items;
    expect(recovered!.methodKeep).toMatchObject({
      state: 'kept', operationId: interrupted!.methodKeep!.operationId,
      publication: { versionId: row.versions![0]!.id, documentRevision: row.revisionAtAdd },
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(s.captureSnapshot).toHaveBeenCalledTimes(1);
    expect(await loadProject(s.project.id)).toEqual(kept);
    expect(useEditorStore.getState().document).toBe(editor.document);
    expect(useEditorStore.getState().history).toBe(editor.history);
  } finally { write.mockRestore(); }
});

it('leaves a legacy intent without retryFrom fenced as uncertain on load and Keep', async () => {
  const s = await setup();
  const [prepared] = (await s.database.listItems('method-job')).items;
  const methodKeep = { state: 'intent', operationId: crypto.randomUUID() };
  // Current journal writers require retryFrom for new intents, so seed the older stored row directly.
  await new Promise<void>((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(AUTOMATION_JOB_ITEMS_STORE, 'readwrite');
      tx.objectStore(AUTOMATION_JOB_ITEMS_STORE).put({ ...prepared, methodKeep });
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => { open.result.close(); reject(tx.error); };
    };
  });
  expect(await s.database.readMethodPublicationData(methodKeep.operationId)).toBeNull();
  expect(await reconcileProjectMethodKeep('method-job', 0, s.ports, 'review')).toBe('uncertain');
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  expect((await s.database.listItems('method-job')).items[0]?.methodKeep).toEqual(methodKeep);
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
  expect(s.captureSnapshot).not.toHaveBeenCalled();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

it.each([
  [false, 'intent'], [false, 'uncertain'], [true, 'intent'], [true, 'uncertain'],
] as const)('withdraws a receipt-free Keep (repeat %s) left at %s without replay', async (repeat, state) => {
  const s = await setup();
  if (repeat) {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  }
  const [previous] = (await s.database.listItems('method-job')).items;
  const active = { ...s.ports, durableLibraryJournal: undefined, async publish(_request: unknown, start: () => Promise<boolean>): Promise<never> {
    expect(await start()).toBe(true);
    const [item] = (await s.database.listItems('method-job')).items;
    expect(item!.methodKeep).toMatchObject({ state: 'intent', retryFrom: previous!.methodKeep?.publication ?? null });
    expect(await reconcileProjectMethodKeep('method-job', 0, s.ports)).toBe('uncertain');
    throw new Error('Interrupted before writing the publication receipt');
  } };
  const write = s.database.writeMethodKeepJournal.bind(s.database);
  const spy = vi.spyOn(s.database, 'writeMethodKeepJournal').mockImplementation((...args) =>
    state === 'intent' && args[3].state === 'uncertain' ? Promise.reject(new Error('Lost the connection')) : write(...args));
  try {
    expect(await keepProjectMethodResults('method-job', [0], active)).toEqual(['uncertain']);
  } finally { spy.mockRestore(); }
  const [abandoned] = (await s.database.listItems('method-job')).items;
  expect(abandoned!.methodKeep!.state).toBe(state);
  expect(await reconcileProjectMethodKeep('method-job', 0, s.ports)).toEqual(repeat
    ? { undoneOperationId: previous!.methodKeep!.operationId } : 'prepared');
  expect((await s.database.listItems('method-job')).items[0]).toEqual(previous);
  expect(s.captureSnapshot).toHaveBeenCalledTimes(repeat ? 1 : 0);
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
});

it('keeps the repeat Keep receipt and fence when the Library head did not advance', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const [previous] = (await s.database.listItems('method-job')).items;
  const library = await import('@/lib/library/libraryDb');
  const spy = vi.spyOn(library, 'mutateProjectTileReferences').mockRejectedValueOnce(new Error('Connection lost before the Library write'));
  try {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  } finally { spy.mockRestore(); }
  const [abandoned] = (await s.database.listItems('method-job')).items;
  expect(abandoned!.methodKeep).toMatchObject({ state: 'intent', retryFrom: previous!.methodKeep!.publication });
  const operationId = abandoned!.methodKeep!.operationId;
  const receipt = await s.database.readMethodPublicationData(operationId);
  expect(receipt).toMatchObject({ operationId, jobId: 'method-job', ordinal: 0 });
  expect(await reconcileProjectMethodKeep('method-job', 0, s.ports)).toBe('uncertain');
  expect(await s.database.readMethodPublicationData(operationId)).toEqual(receipt);
  expect((await s.database.listItems('method-job')).items[0]).toEqual(abandoned);
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  expect(s.captureSnapshot).toHaveBeenCalledTimes(2);
});

it('blocks bulk Keep when a ready row became undone before its turn', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const write = vi.spyOn(s.database, 'writeMethodKeepJournal');
  try {
    expect(await keepProjectMethodResults('method-job', [0], s.ports, undefined, 'ready-only')).toEqual(['unavailable']);
    expect(write).not.toHaveBeenCalled();
    expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
  } finally { write.mockRestore(); }
});

it('repeats only the exact selected Undo operations in batch', async () => {
  const s = await setup(false, true);
  s.setOpen(false);
  const first = await detachedPreparation(s, [0, 1]);
  expect(await keepProjectMethodResults('method-job', [0, 1], { ...s.ports, prepareKeep: first.prepareKeep })).toEqual(['kept', 'kept']);
  for (const ordinal of [0, 1]) expect(await undoProjectMethodResult('method-job', ordinal, s.ports)).toBe('undone');
  const { items } = await s.database.listItems('method-job');
  const operationId = items[0]!.methodKeep!.operationId;
  const undoneOperations = new Map([[0, operationId], [1, 'old-undo'], [2, 'missing-undo']]);
  const next = await detachedPreparation(s, [0, 1, 2]);
  expect(await keepProjectMethodResults('method-job', [0, 1, 2], { ...s.ports, prepareKeep: next.prepareKeep }, undefined, { undoneOperations }))
    .toEqual(['kept', 'unavailable', 'unavailable']);
  const project = (await loadProject(s.project.id))!;
  expect(project.documents[0]!.versions).toHaveLength(1);
  expect(project.documents.slice(1)).toEqual(first.original.documents.slice(1));
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const restored = (await loadProject(s.project.id))!.documents[0]!;
  expect({ ...restored, thumbnail: await libraryThumbnailDataUrl(restored.thumbnail) }).toEqual({
    ...first.original.documents[0],
    thumbnail: await libraryThumbnailDataUrl(first.original.documents[0]!.thumbnail),
  });
});

it.each(['saved', 'aborted'] as const)('uses the existing unsaved Redo command when repeat Keep is %s', async outcome => {
  const s = await setup(false, true);
  const thumbnail = await libraryThumbnailDataUrl(s.project.documents[0]!.thumbnail);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const [previous] = (await s.database.listItems('method-job')).items;
  const original = (await loadProject(s.project.id))!.documents[0]!;
  const command = useEditorStore.getState().history.redoStack.at(-1)!;
  useEditorStore.getState().redo();
  const editor = useEditorStore.getState();
  expect(editor.history.undoStack.at(-1)).toBe(command);
  expect(s.ports.rekeepEditorState(s.project.id, original.id, previous!.methodKeep!.operationId, original)).toBe('redone');
  const uploads = s.uploadAndVerifyPixelsToLayerChecked.mock.calls.length;
  const abort = outcome === 'aborted' ? abortProjectWrite(undefined, s.project.id) : undefined;
  try {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual([outcome === 'saved' ? 'kept' : 'not-kept']);
  } finally { abort?.mockRestore(); }
  expect(useEditorStore.getState().document).toBe(editor.document);
  expect(useEditorStore.getState().history).toBe(editor.history);
  expect(s.uploadAndVerifyPixelsToLayerChecked).toHaveBeenCalledTimes(uploads);
  if (outcome === 'aborted') {
    expect((await loadProject(s.project.id))!.documents[0]).toEqual(original);
    expect((await s.database.listItems('method-job')).items[0]).toEqual(previous);
  } else {
    expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
    expect(useEditorStore.getState().document).toBe(s.before);
    const restored = (await loadProject(s.project.id))!.documents[0]!;
    expect({ ...restored, thumbnail }).toEqual({ ...original, thumbnail });
    expect(await libraryThumbnailDataUrl(restored.thumbnail)).toBe(thumbnail);
  }
});

it.each(['hydration', 'before state', 'redone handle'] as const)('refuses repeat Keep before any write for %s', async reason => {
  const s = await setup(reason === 'redone handle');
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const editor = useEditorStore.getState();
  const command = editor.history.redoStack.at(-1)!;
  if (reason === 'before state') useEditorStore.setState({ document: { ...s.before } });
  if (reason === 'redone handle') editor.redo();
  const ownSpill = Object.getOwnPropertyDescriptor(command, 'spill');
  if (reason === 'hydration') Object.defineProperty(command, 'spill', { configurable: true, value: { ...command.spill, needsHydration: () => true } });
  const write = vi.spyOn(s.database, 'writeMethodKeepJournal');
  try {
    const expected = reason === 'redone handle' ? 'redone-undo-first' : 'rekeep-fresh';
    const [previous] = (await s.database.listItems('method-job')).items;
    const ref = (await loadProject(s.project.id))!.documents[0]!;
    expect(s.ports.rekeepEditorState(s.project.id, ref.id, previous!.methodKeep!.operationId, ref)).toBe(expected);
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual([expected]);
    expect(write).not.toHaveBeenCalled();
    expect(s.captureSnapshot).toHaveBeenCalledTimes(reason === 'redone handle' ? 2 : 1);
  } finally {
    write.mockRestore();
    if (ownSpill) Object.defineProperty(command, 'spill', ownSpill);
    else if (reason === 'hydration') Reflect.deleteProperty(command, 'spill');
  }
});

it.each([
  ['an additional editor edit after Redo', 'stale-source'],
  ['a mismatched snapshot-backed Redo before-state witness', 'redone-undo-first'],
] as const)('refuses repeat Keep before any write for %s', async (_reason, expected) => {
  const s = await setup(false, true);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  useEditorStore.getState().redo();
  const before = await loadProject(s.project.id);
  const ref = before!.documents[0]!;
  expect(ref.source.kind).toBe('snapshot');
  const [item] = (await s.database.listItems('method-job')).items;
  const operationId = item!.methodKeep!.operationId;
  expect(s.ports.rekeepEditorState(s.project.id, ref.id, operationId, ref)).toBe('redone');
  const matches = editorStore.matchesDocumentResourceRedo;
  // History itself refuses a mismatched predecessor, so inject it at the Keep-side witness read.
  const witness = expected === 'redone-undo-first' ? vi.spyOn(editorStore, 'matchesDocumentResourceRedo')
    .mockImplementation((command, prior, after) => matches(command, { ...prior }, after)) : undefined;
  const write = vi.spyOn(s.database, 'writeMethodKeepJournal');
  const receipt = vi.spyOn(s.database, 'writeMethodPublicationData');
  try {
    if (expected === 'stale-source') {
      const redone = useEditorStore.getState().document!;
      useEditorStore.getState().commitDocumentChange('Person edit', redone, { ...redone, name: 'Edited after Redo' });
    } else {
      expect(s.ports.rekeepEditorState(s.project.id, ref.id, operationId, ref)).toBe('redone-undo-first');
    }
    const editor = useEditorStore.getState();
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual([expected]);
    expect(write).not.toHaveBeenCalled();
    expect(receipt).not.toHaveBeenCalled();
    expect(s.captureSnapshot).toHaveBeenCalledTimes(1);
    expect(await loadProject(s.project.id)).toEqual(before);
    expect((await s.database.listItems('method-job')).items[0]).toEqual(item);
    expect(useEditorStore.getState().document).toBe(editor.document);
    expect(useEditorStore.getState().history).toBe(editor.history);
  } finally { receipt.mockRestore(); write.mockRestore(); witness?.mockRestore(); }
});

it('refuses a source or Keep when a legacy ref ID is shared by two photos, and never replaces both rows', async () => {
  const s = await setup();
  const { readProjectMethodSource } = await import('./projectMethodSourceReader');
  const stored = (await loadProject(s.project.id))!;
  const duplicate = { ...structuredClone(stored.documents[1]!), id: stored.documents[0]!.id, title: 'Other photo' };
  await putLegacyRow({ ...stored, updatedAt: stored.updatedAt + 1, documents: [...stored.documents, duplicate] });
  const withDuplicate = (await loadProject(s.project.id))!;
  expect(withDuplicate.documents.filter(ref => ref.id === stored.documents[0]!.id)).toHaveLength(2);
  await expect(readProjectMethodSource(withDuplicate, stored.documents[0]!.id)).rejects.toThrow('project-photo-ambiguous');
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['stale-source']);
  expect((await loadProject(s.project.id))!.documents.filter(ref => ref.id === stored.documents[0]!.id).map(ref => ref.title)).toEqual([stored.documents[0]!.title, 'Other photo']);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});
it('refuses Undo when a duplicate ref ID appears after Keep', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  s.setOpen(false);
  const stored = (await loadProject(s.project.id))!;
  const duplicate = { ...structuredClone(stored.documents[0]!), title: 'Other photo' };
  await putLegacyRow({ ...stored, updatedAt: stored.updatedAt + 1, documents: [...stored.documents, duplicate] });
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).not.toBe('undone');
  expect((await loadProject(s.project.id))!.documents.filter(ref => ref.id === stored.documents[0]!.id).every(ref => ref.versions?.length === 1)).toBe(true);
});
it('a refused Keep in an open photo keeps the person\'s Redo history and is not itself redoable', async () => {
  const s = await setup();
  const document = useEditorStore.getState().document!;
  useEditorStore.getState().commitDocumentChange('Person edit', document, { ...document, name: 'Edited' });
  useEditorStore.getState().undo();
  const redo = useEditorStore.getState().history.redoStack.slice();
  expect(redo).toHaveLength(1);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['not-kept']);
  expect(useEditorStore.getState().history.redoStack).toEqual(redo);
  useEditorStore.getState().redo();
  expect(useEditorStore.getState().document?.name).toBe('Edited');
  useEditorStore.getState().undo();
  // With no Redo history, a refusal after the edit was applied leaves neither Undo nor Redo entries behind.
  useEditorStore.setState(state => ({ history: { ...state.history, redoStack: [] } }));
  s.captureSnapshot.mockRejectedValueOnce(new Error('capture refused'));
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['not-kept']);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
});
it('fences Keep against the captured row, so a concurrent rename is neither overwritten nor rolled back, and Keep can be retried', async () => {
  const s = await setup();
  const write = s.database.writeMethodPublicationData.bind(s.database);
  vi.spyOn(s.database, 'writeMethodPublicationData').mockImplementationOnce(async data => {
    const ok = await write(data);
    await mutateProject(s.project.id, project => ({ ...project, updatedAt: project.updatedAt + 1,
      documents: project.documents.map((ref, i) => i === 0 ? { ...ref, title: 'Renamed elsewhere' } : ref) }), 'not-the-person');
    return ok;
  });
  // The confirmed no-op retires the prepared receipt and intent together, so the result stays keepable.
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['not-kept']);
  const after = (await loadProject(s.project.id))!.documents[0]!;
  expect(after.title).toBe('Renamed elsewhere');
  expect(after.versions).toHaveLength(0);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect((await loadProject(s.project.id))!.documents[0]!.title).toBe('Renamed elsewhere');
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]!.title).toBe('Renamed elsewhere');
});
it('keeps the no-replay fence when the Library write outcome is ambiguous', async () => {
  const s = await setup();
  const library = await import('@/lib/library/libraryDb');
  const spy = vi.spyOn(library, 'mutateProjectTileReferences').mockRejectedValueOnce(new Error('write outcome unknown'));
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  spy.mockRestore();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
});

it('clears import provenance on Keep and restores the exact untouched snapshot provenance on Undo and repeat Keep/Undo', async () => {
  const s = await setup(false, true);
  const sourceByteHash = 'a'.repeat(64);
  const importedSnapshot = {
    tileDocumentId: 'head-0',
    revision: 1,
    sourceByteHash,
    byteLength: 4096,
    compositeHash: 'b'.repeat(64),
  };
  await mutateProject(s.project.id, project => ({
    ...project,
    updatedAt: project.updatedAt + 1,
    documents: project.documents.map((ref, index) => index === 0 ? { ...ref, sourceByteHash, importedSnapshot } : ref),
  }), 'not-the-person');
  const before = structuredClone((await loadProject(s.project.id))!.documents[0]!);
  const beforeThumbnail = await libraryThumbnailDataUrl(before.thumbnail);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
    const kept = (await loadProject(s.project.id))!.documents[0]!;
    expect(kept.sourceByteHash).toBeUndefined();
    expect(kept.importedSnapshot).toBeUndefined();
    expect(kept.versions).toHaveLength(1);
    expect(kept.versions![0]!.sourceByteHash).toBe(sourceByteHash);

    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
    const restored = (await loadProject(s.project.id))!.documents[0]!;
    expect({ ...restored, thumbnail: await libraryThumbnailDataUrl(restored.thumbnail) }).toEqual({
      ...before,
      thumbnail: beforeThumbnail,
    });
    expect(restored.sourceByteHash).toBe(sourceByteHash);
    expect(restored.importedSnapshot).toEqual(importedSnapshot);
    expect(useEditorStore.getState().document).toBe(s.before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  }
});

it('clears sourceByteHash when Keep promotes a handle-backed photo and restores it on Undo', async () => {
  const s = await setup(true);
  const sourceByteHash = 'c'.repeat(64);
  await mutateProject(s.project.id, project => ({
    ...project,
    updatedAt: project.updatedAt + 1,
    documents: project.documents.map((ref, index) => index === 0 ? { ...ref, sourceByteHash } : ref),
  }), 'not-the-person');
  const before = structuredClone((await loadProject(s.project.id))!.documents[0]!);

  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const kept = (await loadProject(s.project.id))!.documents[0]!;
  expect(kept.source.kind).toBe('snapshot');
  expect(kept.sourceByteHash).toBeUndefined();
  expect(kept.importedSnapshot).toBeUndefined();
  expect(kept.versions).toHaveLength(1);
  expect(kept.versions![0]!.sourceByteHash).toBe(sourceByteHash);

  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const restored = (await loadProject(s.project.id))!.documents[0]!;
  expect(restored).toEqual(before);
  expect(restored.source.kind).toBe('handle');
  expect(restored.sourceByteHash).toBe(sourceByteHash);
  expect(useEditorStore.getState().document).toBe(s.before);
});

it.each(['rating', 'title', 'sourceByteHash', 'importedSnapshot'] as const)(
  'refuses Undo when %s changes on the kept photo after Keep',
  async change => {
    const s = await setup();
    const sourceByteHash = 'd'.repeat(64);
    const importedSnapshot = {
      tileDocumentId: 'head-0',
      revision: 1,
      sourceByteHash,
      byteLength: 2048,
      compositeHash: 'e'.repeat(64),
    };
    await mutateProject(s.project.id, project => ({
      ...project,
      updatedAt: project.updatedAt + 1,
      documents: project.documents.map((ref, index) => index === 0 ? { ...ref, sourceByteHash, importedSnapshot } : ref),
    }), 'not-the-person');
    expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
    const keptBeforeMutation = (await loadProject(s.project.id))!.documents[0]!;
    expect(keptBeforeMutation.source.kind).toBe('snapshot');

    await mutateProject(s.project.id, project => ({
      ...project,
      updatedAt: project.updatedAt + 1,
      documents: project.documents.map((ref, index) => {
        if (index !== 0) return ref;
        if (change === 'rating') return { ...ref, rating: 5 };
        if (change === 'title') return { ...ref, title: 'Renamed after Keep' };
        if (change === 'sourceByteHash') return { ...ref, sourceByteHash: 'f'.repeat(64) };
        return {
          ...ref,
          importedSnapshot: {
            ...importedSnapshot,
            tileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : 'head-0',
            revision: ref.revisionAtAdd ?? 1,
          },
        };
      }),
    }), 'not-the-person');
    const mutated = (await loadProject(s.project.id))!.documents[0]!;
    const editorDocument = useEditorStore.getState().document;

    expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('unavailable');
    expect((await loadProject(s.project.id))!.documents[0]).toEqual(mutated);
    expect((await s.database.listItems('method-job')).items[0]?.methodKeep?.state).toBe('kept');
    expect(useEditorStore.getState().document).toBe(editorDocument);
  },
);

it('does not retain a mismatched importedSnapshot provenance on Undo', async () => {
  const s = await setup();
  const sourceByteHash = 'a'.repeat(64);
  const mismatchedImportedSnapshot = {
    tileDocumentId: 'different-head',
    revision: 1,
    sourceByteHash,
    byteLength: 1024,
    compositeHash: 'b'.repeat(64),
  };
  await mutateProject(s.project.id, project => ({
    ...project,
    updatedAt: project.updatedAt + 1,
    documents: project.documents.map((ref, index) => index === 0
      ? { ...ref, sourceByteHash, importedSnapshot: mismatchedImportedSnapshot }
      : ref),
  }), 'not-the-person');
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const restored = (await loadProject(s.project.id))!.documents[0]!;
  expect(restored.importedSnapshot).toBeUndefined();
});

describe('projectMethodLibrary.folder', () => {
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
      }) }), 'not-the-person');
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
});

describe('projectMethodLibrary.preparedFolder', () => {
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
});

describe('projectMethodLibrary.undoLinkedOriginal', () => {
  // Method Keep of a linked photo archives its original pixels as the prior version and moves the link into
  // originalFolder/originalHandle. Undo relinks only when the file still holds the exact witnessed bytes; a
  // missing, refused, unreachable or rewritten file keeps the archived original as the head instead of dropping
  // it. Undo reads the link query-only and never writes to the folder.
  const GRANT = 'a'.repeat(32);
  const PATH = 'shoots/day 1/photo.png';
  const initial = useEditorStore.getState();
  beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
  afterEach(() => { useEditorStore.setState(initial, true); vi.unstubAllGlobals(); installPlatformHost(webPlatformHost); });

  type FolderAnswer = { ok: true; value: Uint8Array } | { ok: false; code: 'not-found' | 'denied' | 'failed' };
  function folderHost(answer: () => FolderAnswer, granted = true) {
    const reads: { grantId: string; path: string }[] = [];
    const write = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
    const refused = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
    installPlatformHost({ ...webPlatformHost, folders: {
      read: async (request: { grantId: string; path: string }) => { reads.push({ grantId: request.grantId, path: request.path }); return answer(); },
      grants: async () => ({ ok: true as const, value: granted ? [{ id: GRANT, name: 'Shoots' }] : [] }),
      pick: refused, entries: refused, write, reveal: refused, watch: refused, unwatch: refused, forget: refused, onChanged: () => () => {},
    } as unknown as PlatformFoldersSection });
    return { reads, write };
  }

  async function kept(source: 'folder' | 'handle' | 'snapshot') {
    const s = await methodJobTestSetup(undefined, source === 'snapshot' ? false : source === 'folder' ? 'folder' : true);
    await s.coordinator.runNext();
    const sample = s.sources[0]!;
    const before = createDocument({ name: 'Photo', width: sample.width, height: sample.height,
      layers: [createRasterLayer({ name: 'Original', width: sample.width, height: sample.height })] });
    before.revision = 1;
    await saveProject(s.project);
    const original = structuredClone((await loadProject(s.project.id))!.documents[0]!);
    useEditorStore.getState().setDocument(before);
    const renderer = { readCompositePixelsSrgb: vi.fn(() => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() })),
      readEarlierCompositePixelsSrgb: () => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() }),
      uploadAndVerifyPixelsToLayerChecked: vi.fn(() => true), uploadMaskDataTopDown: () => undefined, disposeLayerResource: vi.fn(), invalidate: () => undefined };
    const captureSnapshot = vi.fn(async (): Promise<snapshots.AuthoritativeSavedProjectDocumentSnapshot> =>
      ({ tileDocumentId: String(crypto.randomUUID()), estimatedBytes: 1000, fidelity: 'editable' }));
    // A stored handle is a plain clone; each test decides what its file answers.
    let handleFile: () => Promise<File> = async () => new File([sample.rgba.slice()], 'photo.png');
    const getFile = vi.fn(() => handleFile());
    const getProject = async (id: string) => {
      const project = await loadProject(id);
      const handle = project?.documents[0]?.originalHandle;
      if (handle) Object.defineProperty(handle, 'getFile', { value: getFile });
      return project;
    };
    const ports = createProjectMethodLibraryPorts({ database: s.database, readSource: s.publication.readSource, getProject,
      withPhoto: async (_projectId, _refId, run) => run({ document: useEditorStore.getState().document!, renderer, assertActive: () => true,
        captureSnapshot, captureThumbnail: async () => null }),
      openPhotoHistory: () => ({ document: useEditorStore.getState().document!, history: useEditorStore.getState().history }),
      onProjectChanged: vi.fn(), cloudBackupEnabled: () => false });
    expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual(['kept']);
    const keptRow = (await loadProject(s.project.id))!.documents[0]!;
    const archived = keptRow.versions!.at(-1)!;
    return { s, ports, sample, original, keptRow, archived, getFile, setHandleFile: (next: () => Promise<File>) => { handleFile = next; } };
  }

  const row = async (projectId: string): Promise<LibraryDocumentRef> => (await loadProject(projectId))!.documents[0]!;
  const journaledForDeletion = async (tileId: string) => (await loadTileMaintenanceRecords()).some(record => record.tileDocumentId === tileId);

  async function expectArchiveKept(projectId: string, original: LibraryDocumentRef, keptRow: LibraryDocumentRef,
    archived: NonNullable<LibraryDocumentRef['versions']>[number]) {
    const after = await row(projectId);
    // The archived original is the head again; the Keep result is gone and the link stays for export-original paths.
    expect(after.source).toEqual({ kind: 'snapshot', tileDocumentId: archived.tileDocumentId, fidelity: 'editable' });
    expect(after.versions).toEqual(original.versions);
    expect(after.storageBytes).toBe(archived.estimatedBytes);
    expect(after.revisionAtAdd).toBe(archived.revisionAtSave);
    if (original.source.kind === 'folder') expect(after.originalFolder).toEqual({ grantId: GRANT, path: PATH });
    else expect('originalFolder' in after).toBe(false);
    expect('originalHandle' in after).toBe(original.source.kind === 'handle');
    expect({ ...after, source: original.source, storageBytes: original.storageBytes, revisionAtAdd: original.revisionAtAdd,
      originalFolder: undefined, originalHandle: undefined }).toEqual({ ...original, originalFolder: undefined, originalHandle: undefined });
    expect(await journaledForDeletion(archived.tileDocumentId)).toBe(false);
    // The Keep result is what Undo discards, as for any Undo.
    expect(keptRow.source.kind === 'snapshot' && await journaledForDeletion(keptRow.source.tileDocumentId)).toBe(true);
  }

  const folderCases: readonly [string, (bytes: Uint8Array) => FolderAnswer, boolean][] = [
    ['deleted', () => ({ ok: false, code: 'not-found' }), true],
    ['rewritten with the same size and other bytes', bytes => ({ ok: true, value: new Uint8Array(bytes.length).fill(7) }), true],
    ['rewritten with another size', bytes => ({ ok: true, value: new Uint8Array([...bytes, 0]) }), true],
    ['no longer granted', () => ({ ok: false, code: 'not-found' }), false],
    ['refused by the shell', () => ({ ok: false, code: 'denied' }), true],
    ['unreadable for another reason', () => ({ ok: false, code: 'failed' }), true],
  ];

  it.each(folderCases)('keeps the archived original on Undo when the folder file was %s after Keep', async (_name, answer, granted) => {
    const { s, ports, sample, original, keptRow, archived } = await kept('folder');
    const host = folderHost(() => answer(sample.rgba), granted);
    expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
    await expectArchiveKept(s.project.id, original, keptRow, archived);
    // The byte check ran exactly once, query-only, and nothing was written to the folder.
    expect(host.reads).toEqual([{ grantId: GRANT, path: PATH }]);
    expect(host.write).not.toHaveBeenCalled();
  });

  it('keeps the archived original on Undo without a folders host (web)', async () => {
    const { s, ports, original, keptRow, archived } = await kept('folder');
    installPlatformHost(webPlatformHost);
    expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
    await expectArchiveKept(s.project.id, original, keptRow, archived);
  });

  it('relinks the folder exactly on Undo when the file still holds the witnessed bytes', async () => {
    const { s, ports, sample, original } = await kept('folder');
    const host = folderHost(() => ({ ok: true, value: sample.rgba.slice() }));
    expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
    const restored = await row(s.project.id);
    expect(restored).toEqual(original);
    expect('originalFolder' in restored).toBe(false);
    expect(host.reads).toHaveLength(1);
    expect(host.write).not.toHaveBeenCalled();
  });

  it.each([
    ['gone (NotFoundError)', () => Promise.reject(new DOMException('gone', 'NotFoundError'))],
    ['refused (NotAllowedError)', () => Promise.reject(new DOMException('refused', 'NotAllowedError'))],
    ['rewritten with other bytes', (bytes: Uint8Array<ArrayBuffer>) => Promise.resolve(new File([new Uint8Array(bytes.length).fill(7)], 'photo.png'))],
    ['rewritten with another size', (bytes: Uint8Array<ArrayBuffer>) => Promise.resolve(new File([bytes, new Uint8Array([0])], 'photo.png'))],
  ] as const)('keeps the archived original on Undo when the handle file is %s', async (_name, file) => {
    const { s, ports, sample, original, keptRow, archived, getFile, setHandleFile } = await kept('handle');
    const host = folderHost(() => ({ ok: false, code: 'failed' }));
    setHandleFile(() => file(sample.rgba.slice()));
    expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
    await expectArchiveKept(s.project.id, original, keptRow, archived);
    expect(getFile).toHaveBeenCalledTimes(1);
    expect(host.reads).toHaveLength(0);
  });

  it('relinks the handle exactly on Undo when its file still holds the witnessed bytes', async () => {
    const { s, ports, original, getFile } = await kept('handle');
    expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
    const restored = await row(s.project.id);
    expect(restored).toEqual(original);
    expect('originalHandle' in restored).toBe(false);
    expect(getFile).toHaveBeenCalledTimes(1);
  });

  it('never reads a link when undoing a snapshot photo', async () => {
    const { s, ports, original, getFile } = await kept('snapshot');
    const host = folderHost(() => ({ ok: true, value: new Uint8Array(1) }));
    expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
    expect(await row(s.project.id)).toEqual(original);
    expect(host.reads).toHaveLength(0);
    expect(getFile).not.toHaveBeenCalled();
  });

  it('keeps the archived original when the Undo request carries no plan target to check against', async () => {
    // A caller that cannot name the witness (an older request shape) never relinks on trust.
    const { s, ports, sample, original, keptRow, archived } = await kept('folder');
    const host = folderHost(() => ({ ok: true, value: sample.rgba.slice() }));
    const item = (await s.database.loadItemWithJob('method-job', 0)).item!;
    const outcome = await ports.undo({ projectId: s.project.id, projectCreatedAt: s.project.createdAt, documentRefId: original.id,
      receipt: item.methodKeep!.publication! }, async () => true);
    expect(outcome).toBe(true);
    await expectArchiveKept(s.project.id, original, keptRow, archived);
    expect(host.reads).toHaveLength(0);
  });

  // Review round 1: the byte check must run after start() (the undo-intent write) and the photo borrow, as close to
  // the Library transaction as the async boundary allows, so a file changed in that window is not relinked.
  async function planTarget(s: Awaited<ReturnType<typeof kept>>['s']) {
    const { readProjectMethodPlan } = await import('./projectMethodPlan');
    const loaded = await s.database.loadItemWithJob('method-job', 0);
    return { item: loaded.item!, target: (await readProjectMethodPlan(loaded.job!.plan)).scope.targets[0] };
  }

  it('keeps the archived original when the folder file is rewritten while Undo writes its intent', async () => {
    const { s, ports, sample, original, keptRow, archived } = await kept('folder');
    let changed = false;
    const host = folderHost(() => changed ? { ok: true, value: new Uint8Array(sample.rgba.length).fill(7) } : { ok: true, value: sample.rgba.slice() });
    const write = s.database.writeMethodKeepJournal.bind(s.database);
    (s.database as { writeMethodKeepJournal: typeof write }).writeMethodKeepJournal = async (...args: Parameters<typeof write>) => {
      if ((args[3] as { state?: string }).state === 'undo-intent') changed = true;
      return write(...args);
    };
    expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
    await expectArchiveKept(s.project.id, original, keptRow, archived);
    expect(host.reads).toHaveLength(1);
    expect(host.write).not.toHaveBeenCalled();
  });

  it('keeps the archived original when the handle file is deleted while Undo writes its intent', async () => {
    const { s, ports, original, keptRow, archived, getFile, setHandleFile } = await kept('handle');
    const write = s.database.writeMethodKeepJournal.bind(s.database);
    (s.database as { writeMethodKeepJournal: typeof write }).writeMethodKeepJournal = async (...args: Parameters<typeof write>) => {
      if ((args[3] as { state?: string }).state === 'undo-intent') setHandleFile(() => Promise.reject(new DOMException('gone', 'NotFoundError')));
      return write(...args);
    };
    expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
    await expectArchiveKept(s.project.id, original, keptRow, archived);
    expect(getFile).toHaveBeenCalledTimes(1);
  });

  it('keeps the archived original when the handle file is rewritten inside start()', async () => {
    const { s, ports, sample, original, keptRow, archived, setHandleFile } = await kept('handle');
    const { item, target } = await planTarget(s);
    const outcome = await ports.undo({ projectId: s.project.id, projectCreatedAt: s.project.createdAt, documentRefId: original.id,
      receipt: item.methodKeep!.publication!, target }, async () => {
        setHandleFile(async () => new File([new Uint8Array(sample.rgba.length).fill(7)], 'photo.png'));
        return true;
      });
    expect(outcome).toBe(true);
    await expectArchiveKept(s.project.id, original, keptRow, archived);
  });

  it('keeps the archived original when the folder grant is forgotten inside start()', async () => {
    const { s, ports, sample, original, keptRow, archived } = await kept('folder');
    let gone = false;
    // A forgotten grant answers the read as not-found (folderHost's grants list only drives the web fallback).
    folderHost(() => gone ? { ok: false, code: 'not-found' } : { ok: true, value: sample.rgba.slice() });
    const { item, target } = await planTarget(s);
    const outcome = await ports.undo({ projectId: s.project.id, projectCreatedAt: s.project.createdAt, documentRefId: original.id,
      receipt: item.methodKeep!.publication!, target }, async () => { gone = true; return true; });
    expect(outcome).toBe(true);
    await expectArchiveKept(s.project.id, original, keptRow, archived);
  });

  it('refuses to relink a handle that is not the one whose bytes were read', async () => {
    // The row's handle is swapped for another file while Undo reads the kept-from file; Undo must not relink to it.
    const { s, ports, sample, original, keptRow, archived, setHandleFile } = await kept('handle');
    setHandleFile(async () => {
      const project = (await loadProject(s.project.id))!;
      await saveProject({ ...project, documents: project.documents.map(d => ({ ...d, originalHandle: { kind: 'file', name: 'someone-else.png' } as unknown as FileSystemFileHandle })) });
      return new File([sample.rgba.slice()], 'photo.png');
    });
    const { item, target } = await planTarget(s);
    const outcome = await ports.undo({ projectId: s.project.id, projectCreatedAt: s.project.createdAt, documentRefId: original.id,
      receipt: item.methodKeep!.publication!, target }, async () => true);
    expect(outcome).toBe('unavailable');
    const after = await row(s.project.id);
    expect(after.source).toEqual(keptRow.source);
    expect(after.versions).toEqual(keptRow.versions);
    expect(await journaledForDeletion(archived.tileDocumentId)).toBe(false);
  });
});

it('undoes a kept Look after the photo was opened and its file noted (lastOpenedAt, openCount and linkedFile are not edits)', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const openedAt = Date.now() + 5_000;
  await mutateProject(s.project.id, project => ({
    ...project,
    lastOpenedAt: openedAt,
    openCount: (project.openCount ?? 0) + 1,
    documents: project.documents.map((ref, i) => i === 0
      ? { ...ref, lastOpenedAt: openedAt, openCount: (ref.openCount ?? 0) + 1, linkedFile: { size: 1, modified: 1 } }
      : ref),
  }), 'not-the-person');
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  const restored = (await loadProject(s.project.id))!.documents[0]!;
  expect(restored.source).toEqual(s.project.documents[0]!.source);
  expect(restored.lastOpenedAt).toBe(openedAt);
  expect(restored.openCount).toBe(1);
});

it('keeps and undoes a Look when pinned versions bring total versions to the limit and preserves headPinned', async () => {
  const s = await setup();
  const versions = Array.from({ length: libraryDb.MAX_DOCUMENT_VERSIONS }, (_, i) => ({
    id: `v-${i}`, tileDocumentId: `tile-v-${i}`, savedAt: i + 1, estimatedBytes: 100, revisionAtSave: 0,
    ...(i < 5 ? { pinned: true } : {}),
  }));
  s.project.documents[0] = { ...s.project.documents[0]!, versions, headPinned: true as const };
  await saveProject(s.project);
  const { readProjectMethodPlan, createProjectMethodSubmission } = await import('./projectMethodPlan');
  const { sampleTestProof, sampleTestVersion } = await import('@/lib/automation/generalImage/methodSampleTestFixtures');
  const { methodSampleWitness } = await import('@/lib/automation/generalImage/methodSampleProof');
  const version = await sampleTestVersion();
  const { proof } = await sampleTestProof(version, 3);
  const witnesses = await Promise.all(s.sources.map(source => methodSampleWitness(source.identity, source)));
  const submission = await createProjectMethodSubmission({
    id: 'method-job-pinned', dedupeKey: 'run-pinned', project: s.project, version, proof,
    targets: witnesses.map((source, index) => ({ documentRefId: s.sources[index]!.identity, source: source! })),
  });
  await s.database.submit(submission);
  await s.coordinator.runNext();
  expect((await readProjectMethodPlan((await s.database.load('method-job-pinned')).job!.plan))?.scope.targets[0]?.versionCount)
    .toBe(libraryDb.MAX_DOCUMENT_VERSIONS);
  expect(await keepProjectMethodResults('method-job-pinned', [0], s.ports)).toEqual(['kept']);
  const afterKeep = (await loadProject(s.project.id))!.documents[0]!;
  expect(afterKeep.headPinned).toBeUndefined();
  expect(afterKeep.versions?.at(-1)?.pinned).toBe(true);
  expect(await undoProjectMethodResult('method-job-pinned', 0, s.ports)).toBe('undone');
  const afterUndo = (await loadProject(s.project.id))!.documents[0]!;
  expect(afterUndo.headPinned).toBe(true);
});
