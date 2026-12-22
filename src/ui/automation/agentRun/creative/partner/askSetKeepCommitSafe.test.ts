// @vitest-environment jsdom
// Ask set Keep: once the Library write committed, nothing that throws may drop the undo receipt. A snapshot Keep loads
// its revert helpers before the write; an engine Keep whose later checks fail still records the kept head with its
// Undo; a linked photo whose bytes Keep could not read is checked at Undo against its ingest digest, and refused
// without one. Every case runs the production Keep and Undo (useAskSetController) and compares the Undo with main's plan.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { ASK_SET_REVIEW_COPY as REVIEW } from './askSetReviewCopy';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import type { AskSetProjectRevertReceipt } from './askSetProjectRevert';
import { useAskSetController } from './useAskSetController';

// Set once the mocked Library write committed the kept head; the revert module fails to load after that, as a chunk
// load can fail mid-session. Its first load in this file is the first Keep, so the snapshot test runs first.
const library = vi.hoisted(() => ({ committed: false, loads: 0 }));
vi.mock('./askSetProjectRevert', async importOriginal => {
  library.loads += 1;
  if (library.committed) throw new Error('Failed to fetch dynamically imported module');
  return await importOriginal<typeof import('./askSetProjectRevert')>();
});
const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));
vi.mock('@/lib/image/pngDecoder', () => ({
  canDecodePngWithoutColorConversion: () => true,
  decodePngPixels: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
}));
vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
    // The Library transaction, run against the store: the transform's answer is what would be written.
    mutateProjectTileReferences: async (projectId: string, transform: (project: LibraryProject) => LibraryProject | null) => {
      const current = useLibraryStore.getState().projects.find(p => p.id === projectId);
      if (!current) return { status: 'missing' as const };
      const next = transform(current);
      if (!next || next === current) return { status: 'no-op' as const, project: current };
      useLibraryStore.setState(state => ({ projects: state.projects.map(p => (p.id === projectId ? next : p)) }));
      return { status: 'changed' as const, project: next };
    },
  };
});
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: async () => ({
  loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
  projectSnapshotStorageHeadroom: async () => Infinity,
  projectDocumentToFile: async () => null,
}) }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

const revertModule = () => import('./askSetProjectRevert');

const GRANT = 'a'.repeat(32);
const ORIGINAL = Uint8Array.from({ length: 1600 }, (_, i) => (i * 7919) % 251);
const REWRITTEN = ORIGINAL.map(value => 255 - value);
const disk = { bytes: ORIGINAL, failRead: false };
const requestPermission = vi.fn(async () => 'denied');
function makeHandle(): FileSystemFileHandle {
  return {
    kind: 'file', name: 'photo.png',
    queryPermission: async () => 'granted',
    requestPermission,
    getFile: async () => new File([disk.bytes.slice()], 'photo.png', { type: 'image/png', lastModified: 100 }),
  } as unknown as FileSystemFileHandle;
}
const folderWrite = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
function installFolders() {
  const refused = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
  installPlatformHost({ ...webPlatformHost, folders: {
    read: async () => ({ ok: true as const, value: disk.bytes.slice() }),
    grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shoots' }] }),
    pick: refused, entries: refused, write: folderWrite, reveal: refused, watch: refused, unwatch: refused, forget: refused,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection });
}

let digest = '';
// jsdom's Blob has no arrayBuffer(); browsers do. Keep's own read fails while disk.failRead is set.
const blobArrayBuffer = Object.getOwnPropertyDescriptor(Blob.prototype, 'arrayBuffer');
beforeAll(() => {
  Object.defineProperty(Blob.prototype, 'arrayBuffer', { configurable: true, value(this: Blob) {
    if (disk.failRead) return Promise.reject(new DOMException('changed', 'NotReadableError'));
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  } });
});
afterAll(() => {
  if (blobArrayBuffer) Object.defineProperty(Blob.prototype, 'arrayBuffer', blobArrayBuffer);
  else delete (Blob.prototype as { arrayBuffer?: unknown }).arrayBuffer;
});
beforeAll(async () => { digest = await sha256Bytes(ORIGINAL); });
const domExceptionProto = Object.getPrototypeOf(DOMException.prototype) as object;
beforeAll(() => { Object.setPrototypeOf(DOMException.prototype, Error.prototype); });
afterAll(() => { Object.setPrototypeOf(DOMException.prototype, domExceptionProto); });

beforeEach(() => {
  disk.bytes = ORIGINAL;
  disk.failRead = false;
  library.committed = false;
  requestPermission.mockClear();
  folderWrite.mockClear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  rememberProjectPhotoSelection('project', []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${next}`; }
    static revokeObjectURL() {}
  });
  installFolders();
});
afterEach(() => {
  cleanup();
  generalImageSessionSetup.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  installPlatformHost(webPlatformHost);
});

const projectWith = (source: LibraryDocumentSource, withDigest = false): LibraryProject => ({
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: [{ id: 'photo-1', title: 'Photo 1', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    revisionAtAdd: 3, storageBytes: 5000, source, ...(withDigest ? { sourceByteHash: digest } : {}) }],
});

/** A Library write like saveProjectEdit's: the kept head is a new snapshot, the previous snapshot head archived. */
function mockLibraryWrite(afterCommit: () => void = () => undefined) {
  return vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (projectId, ref) => {
    const prev = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null;
    const saved: LibraryDocumentRef = { ...ref, revisionAtAdd: 7, storageBytes: 9000, width: 20, height: 20,
      source: { kind: 'snapshot', tileDocumentId: 'kept-tile', fidelity: 'editable' },
      versions: prev ? [...(ref.versions ?? []), { id: 'archived', savedAt: 5, tileDocumentId: prev, estimatedBytes: 5000, revisionAtSave: 3 }]
        : ref.versions };
    useLibraryStore.setState(state => ({ projects: state.projects.map(p => p.id === projectId
      ? { ...p, updatedAt: 6, documents: p.documents.map(d => (d.id === ref.id ? saved : d)) } : p) }));
    library.committed = true;
    afterCommit();
    return saved;
  });
}

/** Main's plan for the Undo of the kept photo: what every Undo here must write. */
async function mainPlan(kept: LibraryProject, before: LibraryProject, reverted: LibraryProject) {
  const { planAskSetProjectRevert } = await revertModule();
  const ref = before.documents[0]!;
  const keptVersion = reverted.documents[0]!.versions?.find(version => version.tileDocumentId === 'kept-tile');
  if (!keptVersion) return null;
  const common = { projectId: 'project', refId: 'photo-1', keptTileDocumentId: 'kept-tile', beforeThumbnail: null };
  const linked = { ...common, keptFidelity: 'editable' as const, keptStorageBytes: 9000, keptRevision: 7, beforeWidth: ref.width,
    beforeHeight: ref.height, beforeLayerCount: ref.layerCount, beforeRevisionAtAdd: ref.revisionAtAdd, beforeStorageBytes: ref.storageBytes };
  const receipt: AskSetProjectRevertReceipt = ref.source.kind === 'snapshot'
    ? { kind: 'version', ...common, archivedVersionId: 'archived', beforeImportedSnapshot: ref.importedSnapshot }
    : ref.source.kind === 'handle' ? { kind: 'handle', handle: ref.source.handle, ...linked }
      : { kind: 'folder', folder: { grantId: GRANT, path: 'photo.png' }, ...linked };
  return planAskSetProjectRevert(kept, receipt, keptVersion.id, keptVersion.savedAt, 20).project;
}

type Hook = { result: { current: ReturnType<typeof useAskSetController> }; unmount: () => void };
async function undo(hook: Hook) {
  const { askSetLinkedRevertCheckCount } = await revertModule();
  const checksBefore = askSetLinkedRevertCheckCount();
  await act(() => hook.result.current.undoTile('photo-1'));
  return { checks: askSetLinkedRevertCheckCount() - checksBefore, tile: hook.result.current.view.tiles[0]!,
    project: useLibraryStore.getState().projects[0]! };
}

/** Keeps photo-1 with a local (non-engine) set Keep through the real controller. */
async function localKeep(source: LibraryDocumentSource, withDigest = false, duringKeep: () => void = () => undefined) {
  const before = projectWith(source, withDigest);
  useLibraryStore.setState({ projects: [before], hubProjectId: 'project' });
  const save = mockLibraryWrite();
  const transient = async (_input: unknown, cb: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
    const doc = createBlankDocument(20, 20, 'Transient');
    useEditorStore.setState({ document: doc });
    return cb({ documentId: doc.id, assertActive: () => undefined });
  };
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientImageDocument: vi.fn(transient),
    withTransientLibrarySnapshotDocument: vi.fn(transient),
  } as unknown as CanvasActions;
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(readAskSetRequest('make every photo warmer', { hasOpenDocument: false, availableSetCount: 1 })!));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready' });
  duringKeep();
  await act(() => hook.result.current.keepTile('photo-1'));
  disk.failRead = false;
  return { hook, before, kept: useLibraryStore.getState().projects[0]!, saves: save.mock.calls.length };
}

it('snapshot Keep: the revert helpers load before the Library write, so a failed load after it cannot drop the Undo', async () => {
  // Nothing loaded the revert module yet: this Keep is its first load, and a load after the commit fails.
  expect(library.loads).toBe(0);
  const lookups = { before: -1 };
  const { hook, before, kept, saves } = await localKeep({ kind: 'snapshot', tileDocumentId: 'tile-1' }, false, () => {
    lookups.before = library.loads;
  });
  expect(lookups.before).toBe(0);
  expect(saves).toBe(1);
  expect(kept.documents[0]!.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'kept-tile' });
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'kept', canUndo: true, note: REVIEW.noteKeptProject });
  const { askSetArchiveLookupCount } = await revertModule();
  // One lookup per Keep, on the production path.
  expect(askSetArchiveLookupCount()).toBe(1);
  library.committed = false;
  const reverted = await undo(hook);
  expect(reverted).toMatchObject({ checks: 0, tile: { status: 'ready', canUndo: false, note: REVIEW.noteUndone } });
  expect(reverted.project.documents[0]!.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'tile-1' });
  expect(reverted.project).toEqual(await mainPlan(kept, before, reverted.project));
  hook.unmount();

  // Control: a second Keep (module already loaded) takes the same path and reaches the lookup once more.
  const again = await localKeep({ kind: 'snapshot', tileDocumentId: 'tile-1' });
  expect(again.hook.result.current.view.tiles[0]).toMatchObject({ status: 'kept', canUndo: true });
  expect(askSetArchiveLookupCount()).toBe(2);
  again.hook.unmount();
});

// ---- Engine Keep: the checks after the save ----

function pairFakeEngine(): string {
  const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
    provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
    modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' })
      : generalImageTestTurn(request, { kind: 'layer-program-plan', intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }], queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
        reframe: null, post: [], summary: 'Adjust.' })),
    experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' },
      report: { summary: 'Changed.', measurements: {} } })),
    cancel: vi.fn(async () => undefined),
  } as unknown as GeneralImageWorkerPort;
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-complete' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  return askSetEngineConsentKey(setup, status);
}

type AfterSave = 'none' | 'revision-moved' | 'history-moved' | 'document-gone';
/** An engine Keep of a closed snapshot photo; `afterSave` disturbs the editor right after the Library write committed. */
async function engineKeep(afterSave: AfterSave) {
  const photo = createBlankDocument(1, 1, 'Photo');
  const before = projectWith({ kind: 'snapshot', tileDocumentId: 'tile-1' });
  useLibraryStore.setState({ projects: [before], hubProjectId: 'project' });
  const save = mockLibraryWrite(() => {
    const editor = useEditorStore.getState();
    const doc = editor.document!;
    if (afterSave === 'revision-moved') useEditorStore.setState({ document: { ...doc, revision: doc.revision + 1 } });
    if (afterSave === 'history-moved') editor.commitDocumentChange('Later edit', doc, { ...doc, name: 'Later' });
    if (afterSave === 'document-gone') useEditorStore.setState({ document: null });
  });
  const publish = vi.fn(async ({ binding }: { binding: { documentId: string; revision: number; generation: number } }) => {
    const current = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Keep', current, { ...current, name: 'Kept' });
    return { status: 'published' as const, historyEntryId: 'keep', layerId: 'layer', form: 'replacement' as const, binding, sourceKey: null };
  });
  const actions = {
    applyAskSetFullSize: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, visit: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
      const editor = useEditorStore.getState();
      editor.setDocument(photo);
      try { return await visit({ documentId: photo.id, assertActive: () => {} }); } finally { useEditorStore.getState().setDocument(null); }
    }),
    generalImage: { capture: vi.fn(async () => {
      const doc = useEditorStore.getState().document!;
      return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
        asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
    }), publish },
    switchDocumentTab: vi.fn(async () => undefined),
  } as unknown as CanvasActions;
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(
    readAskSetRequest('replace the background in all project photos with a beach', { hasOpenDocument: false, availableSetCount: 1 })!,
    undefined, () => undefined));
  await act(() => hook.result.current.startEngine(pairFakeEngine()));
  const tile = hook.result.current.view.tiles[0]!;
  expect(tile.afterUrl).toBeTruthy();
  await act(() => hook.result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready' });
  await act(() => hook.result.current.keepTile(tile.id));
  return { hook, before, kept: useLibraryStore.getState().projects[0]!, saves: save.mock.calls.length, publishes: publish.mock.calls.length, save, publish };
}

it('engine Keep: a check failing after the Library write committed still records the kept head and its Undo', async () => {
  await revertModule(); // Loaded before any commit: this test isolates the engine checks from the chunk load.
  const outcomes: Record<string, unknown> = {};
  for (const afterSave of ['none', 'revision-moved', 'history-moved', 'document-gone'] as const) {
    const { hook, before, kept, saves, publishes } = await engineKeep(afterSave);
    const keptTile = hook.result.current.view.tiles[0]!;
    library.committed = false;
    const reverted = await undo(hook);
    outcomes[afterSave] = {
      saves, publishes, kept: { status: keptTile.status, canUndo: keptTile.canUndo, note: keptTile.note },
      keptHead: kept.documents[0]!.source,
      undone: { status: reverted.tile.status, canUndo: reverted.tile.canUndo, note: reverted.tile.note, checks: reverted.checks },
      asMain: JSON.stringify(reverted.project) === JSON.stringify(await mainPlan(kept, before, reverted.project)),
    };
    hook.unmount();
  }
  const expected = { saves: 1, publishes: 1, kept: { status: 'kept', canUndo: true, note: REVIEW.noteKeptProject },
    keptHead: { kind: 'snapshot', tileDocumentId: 'kept-tile', fidelity: 'editable' },
    undone: { status: 'ready', canUndo: false, note: REVIEW.noteUndone, checks: 0 }, asMain: true };
  expect(outcomes).toEqual({ none: expected, 'revision-moved': expected, 'history-moved': expected, 'document-gone': expected });
});

it('engine Keep: an undone project photo keeps the same result again, saved once each time, and undoes again', async () => {
  const { hook, before, save, publish } = await engineKeep('none');
  library.committed = false;
  await undo(hook);
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'kept', canUndo: true, note: REVIEW.noteKeptProject });
  expect(save).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenCalledTimes(2);
  const [first, again] = publish.mock.calls.map(([request]) => (request as unknown as { pixels: { rgbaBase64: string } }).pixels.rgbaBase64);
  expect(again).toBe(first);
  library.committed = false;
  const reverted = await undo(hook);
  expect(reverted.project.documents[0]!.source).toEqual(before.documents[0]!.source);
  expect(reverted.tile).toMatchObject({ status: 'ready', note: REVIEW.noteUndone });
});

it('engine Keep: a Keep again that cannot be confirmed is not offered a third time', async () => {
  const { hook, save, publish } = await engineKeep('none');
  library.committed = false;
  await undo(hook);
  publish.mockImplementationOnce(async () => ({ status: 'uncertain' }) as never);
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', checked: false, note: REVIEW.noteKeepUnconfirmed });
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(publish).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledTimes(1);
});

it('engine Keep: a photo replaced between its Undo and the re-read is not offered the old result', async () => {
  const { hook, publish } = await engineKeep('none');
  library.committed = false;
  const stop = useLibraryStore.subscribe(state => {
    const project = state.projects[0]!, photo = project.documents[0]!;
    if (photo.source.kind !== 'snapshot' || photo.source.tileDocumentId !== 'tile-1') return;
    // The mocked capture answers the same pixels for any photo, as a large photo's reduced capture can.
    useLibraryStore.setState({ projects: [{ ...project, documents: [{ ...photo, source: { ...photo.source, tileDocumentId: 'replaced' } }] }] });
  });
  await undo(hook);
  stop();
  expect(useLibraryStore.getState().projects[0]!.documents[0]!.source).toMatchObject({ tileDocumentId: 'replaced' });
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'undone', note: REVIEW.noteUndoneEngine });
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(publish).toHaveBeenCalledOnce();
});

// ---- Linked photo whose bytes Keep could not read ----

it('handle: Undo after a failed Keep-time read checks the ingest digest, and refuses without one', async () => {
  await revertModule();
  const handleKeep = async (withDigest: boolean) => {
    const result = await localKeep({ kind: 'handle', handle: makeHandle() }, withDigest, () => { disk.failRead = true; });
    expect(result.hook.result.current.view.tiles[0]).toMatchObject({ status: 'kept', canUndo: true });
    expect(result.saves).toBe(1);
    library.committed = false;
    return result;
  };

  // The bytes still match the ingest digest: reverts exactly as main.
  const match = await handleKeep(true);
  const reverted = await undo(match.hook);
  expect(reverted).toMatchObject({ checks: 1, tile: { status: 'ready', canUndo: false, note: REVIEW.noteUndone } });
  expect(reverted.project.documents[0]!.source).toMatchObject({ kind: 'handle' });
  expect(reverted.project).toEqual(await mainPlan(match.kept, match.before, reverted.project));
  match.hook.unmount();

  const { ASK_SET_REVERT_LINK_CHANGED_NOTE } = await revertModule();
  // Same size, other bytes than at ingest: refused, the row untouched.
  const changed = await handleKeep(true);
  disk.bytes = REWRITTEN;
  const refused = await undo(changed.hook);
  expect(refused).toMatchObject({ checks: 1, tile: { status: 'kept', canUndo: true, note: ASK_SET_REVERT_LINK_CHANGED_NOTE } });
  expect(refused.project.documents[0]).toBe(changed.kept.documents[0]);
  changed.hook.unmount();

  // No digest at all: nothing to check the file against, so refused even when the bytes are unchanged.
  disk.bytes = ORIGINAL;
  const none = await handleKeep(false);
  const unchecked = await undo(none.hook);
  expect(unchecked).toMatchObject({ checks: 1, tile: { status: 'kept', canUndo: true, note: ASK_SET_REVERT_LINK_CHANGED_NOTE } });
  expect(unchecked.project.documents[0]).toBe(none.kept.documents[0]);
  none.hook.unmount();

  // Query-only: never a permission prompt, never a folder write.
  expect(requestPermission).not.toHaveBeenCalled();
  expect(folderWrite).not.toHaveBeenCalled();
});

it('handle: a Keep that read the bytes is unchanged (checked against what Keep read)', async () => {
  await revertModule();
  const { hook, before, kept } = await localKeep({ kind: 'handle', handle: makeHandle() }, false);
  library.committed = false;
  const reverted = await undo(hook);
  expect(reverted).toMatchObject({ checks: 1, tile: { status: 'ready', note: REVIEW.noteUndone } });
  expect(reverted.project).toEqual(await mainPlan(kept, before, reverted.project));
  hook.unmount();
});
