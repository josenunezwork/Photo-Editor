import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import { useAskSetController } from './useAskSetController';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';

const segmentation = vi.hoisted(() => ({ face: null as FaceConfidenceGridV1 | null }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (_source: unknown, _signal: unknown, _inference: unknown, options: { onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void }) => {
    options.onFaceGrid?.(segmentation.face);
    return null;
  },
}));

const storage = vi.hoisted(() => ({ available: 0, materialize: vi.fn() }));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: vi.fn(async (_project: string, ref: LibraryDocumentRef) => ref) }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: async () => ({
  loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
  projectSnapshotStorageHeadroom: async () => storage.available,
  projectDocumentToFile: storage.materialize,
}) }));
const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 3 }, (_, i) => ({ id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` } })) };

beforeEach(() => {
  segmentation.face = null;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, []);
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:preview'; } static revokeObjectURL() {} });
});

it.each([false, true])('preserves person safety for every detected face (%s)', async portraitEvidence => {
  segmentation.face = { grid: new Float32Array(256 * 256), portraitEvidence,
    preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: 20, sourceHeight: 20,
      padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('put every product on white')));
  expect(result.current.view.tiles).toHaveLength(3);
  for (const tile of result.current.view.tiles) {
    expect(tile.skipped).toBe(true);
    expect(tile.checked).toBe(false);
    expect(tile.note).toBe(COPY.noteSkippedPortrait);
  }
});

it('reports uncertain portrait classification instead of claiming absence from missing evidence', async () => {
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make all portraits warmer')));
  expect(result.current.view.tiles.every(tile => tile.skipped && tile.note === COPY.noteSkippedNotPortrait)).toBe(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function compile(text: string) {
  const intent = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 3 });
  if (!intent) throw new Error('Expected set request');
  return intent;
}

describe('whole-set controller', () => {
  it('starts with editable project results and retains an explicit one-layer choice', () => {
    const { result } = renderHook(() => useAskSetController({ actions: null }));
    expect(result.current.view.fidelity).toBe('editable');
    act(() => result.current.setFidelity('flattened'));
    expect(result.current.view.fidelity).toBe('flattened');
  });
  it('asks once which numbered reference “this one” means without an open photo or selection, then uses the answer', async () => {
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));
    await act(() => result.current.startSetDraft(compile('give all of these the same warm look as this one')));
    expect(reply).toHaveBeenCalledExactlyOnceWith(COPY.replyClarifyOnce('this one', [], 3), false, expect.any(String));
    expect(result.current.view.firstPreviewMs).toBeNull();
    await act(() => result.current.handleFollowUp('this one'));
    expect(reply).toHaveBeenCalledTimes(1);
    await act(() => result.current.handleFollowUp('#2'));
    expect(result.current.view.intent?.referenceLook?.target).toEqual({ ordinal: 2 });
    expect(result.current.view.preparing).toBe(false);
  });

  it('blocks a storage-short Keep All before the first full-size publication and reports the safe count', async () => {
    const visit = vi.fn(async () => project.documents[0]);
    const actions = { applyAskSetFullSize: vi.fn(), withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions;
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions, onReply: reply }));
    await act(() => result.current.startSetDraft(compile('make all photos warmer')));
    expect(result.current.view.tiles.every(tile => tile.status === 'ready' && tile.checked)).toBe(true);
    storage.available = 4000 * 3000 * 4 + 65_536;
    await act(() => result.current.keepAll());
    expect(result.current.view.storageNotice).toBe(COPY.storageBeforeKeep(1, 3));
    expect(actions.withTransientLibrarySnapshotDocument).not.toHaveBeenCalled();
    expect(actions.applyAskSetFullSize).not.toHaveBeenCalled();
    expect(result.current.view.tiles.every(tile => tile.status === 'ready')).toBe(true);
    expect(project.documents.every(ref => !ref.versions?.length)).toBe(true);
    storage.available = Infinity;
    await act(() => result.current.keepAll());
    expect(result.current.view.storageNotice).toBeNull();
    expect(result.current.view.tiles.every(tile => tile.status === 'kept')).toBe(true);
    expect(reply).toHaveBeenLastCalledWith(COPY.replyKeptSet(3, 3), false, expect.any(String),
      project.documents.map(ref => ({ projectId: project.id, photoId: ref.id })));
  });
});


it('retains the kept open-tab state when another tile is changed', async () => {
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  const document = createBlankDocument(20, 20, 'Open photo');
  useEditorStore.setState({ document });
  const session = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({ activeTabId: 'tab-1', tabs: [1, 2].map(i => ({ ...createEmptyDocumentTab(`tab-${i}`),
    kind: 'document' as const, title: `Photo ${i}`, session })) });
  const actions = { switchDocumentTab: vi.fn(), applyAskSetFullSize: vi.fn(async () => document),
    sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) })) } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all open photos warmer')));
  await act(() => result.current.keepTile('tab-1'));
  expect(result.current.view.tiles[0]?.status).toBe('kept');
  act(() => result.current.toggleChecked('tab-2', false));
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});


it('drafts the selected project rather than the unrelated editor photo’s project', async () => {
  const previous = createBlankDocument(20, 20, 'Previous photo');
  rememberProjectDocumentLink(previous.id, { projectId: 'unrelated', refId: 'old' });
  useEditorStore.setState({ document: previous });
  useAgentWorkspaceStore.setState({ projectScopeId: project.id });
  rememberProjectPhotoSelection(project.id, ['photo-1', 'photo-3']);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make these consistent')));
  expect(result.current.view.scope).toBe('selection');
  expect(result.current.view.projectId).toBe(project.id);
  expect(result.current.view.tiles.map(tile => tile.projectRefId)).toEqual(['photo-1', 'photo-3']);
  expect(result.current.view.tiles.every(tile => tile.status === 'ready')).toBe(true);
  expect(useEditorStore.getState().document).toBe(previous);
  useAgentWorkspaceStore.setState({ projectScopeId: null });
});

it('keeps a chosen review scope for later requests until the person changes it', async () => {
  rememberProjectPhotoSelection(project.id, ['photo-1']);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make these consistent')));
  expect(result.current.view.scope).toBe('selection');
  await act(async () => result.current.changeScope('project'));
  expect(result.current.view.scope).toBe('project');
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  expect(result.current.view.scope).toBe('project');
  expect(result.current.view.tiles).toHaveLength(3);
  await act(() => result.current.startSetDraft(compile('make selected photos brighter')));
  expect(result.current.view.scope).toBe('selection');
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  expect(result.current.view.scope).toBe('selection');
  expect(result.current.view.tiles).toHaveLength(1);
});

it('does not carry a chosen scope into another project', async () => {
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make these consistent')));
  await act(async () => result.current.changeScope('project'));
  const other = { ...project, id: 'other-project' };
  useLibraryStore.setState({ projects: [project, other], hubProjectId: other.id });
  rememberProjectPhotoSelection(other.id, ['photo-2']);
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  expect(result.current.view.scope).toBe('selection');
  expect(result.current.view.tiles.map(tile => tile.id)).toEqual(['photo-2']);
});

it('sends preparation and follow-up replies to their request callbacks and button replies to separate actions', async () => {
  const actionReply = vi.fn();
  const draftReply = vi.fn();
  const skipReply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: null, onReply: actionReply }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer'), undefined, draftReply));
  expect(draftReply).toHaveBeenLastCalledWith(COPY.replyDraftedSet('warmer', 3, 0), true);
  expect(actionReply).not.toHaveBeenCalled();
  await act(() => result.current.handleFollowUp('Skip #2', () => skipReply));
  expect(skipReply).toHaveBeenCalledWith(COPY.replySkippedTiles([2]), true);
  const previousDraft = draftReply.mock.calls;
  const previousSkip = skipReply.mock.calls;
  storage.available = 0;
  await act(() => result.current.keepAll());
  expect(actionReply).toHaveBeenCalledWith(COPY.storageBeforeKeep(0, 2), false, expect.any(String));
  expect(draftReply.mock.calls).toEqual(previousDraft);
  expect(skipReply.mock.calls).toEqual(previousSkip);
});

it('settles a replaced preparation on its own request without leaving a stale preparing reply', async () => {
  let release: (value: null) => void = () => {};
  const pending = new Promise<null>(resolve => { release = resolve; });
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementationOnce(() => pending);
  const firstReply = vi.fn();
  const secondReply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  let first: Promise<void>;
  act(() => { first = result.current.startSetDraft(compile('make all photos warmer'), undefined, firstReply); });
  await waitFor(() => expect(askPreparationWorkerClient.analyzeSetTile).toHaveBeenCalled());
  await act(() => result.current.startSetDraft(compile('make all photos brighter'), undefined, secondReply));
  expect(firstReply).toHaveBeenLastCalledWith(COPY.replyPreparationStopped, false);
  expect(secondReply).toHaveBeenLastCalledWith(COPY.replyDraftedSet('brighter', 3, 0), true);
  await act(async () => { release(null); await first!; });
  expect(firstReply).toHaveBeenLastCalledWith(COPY.replyPreparationStopped, false);
});

it('requires the smaller-version action after a texture refusal and never lets Keep All choose it', async () => {
  storage.available = Infinity;
  storage.materialize.mockResolvedValue(new File(['pixels'], 'smaller.png', { type: 'image/png' }));
  const visit = vi.fn().mockRejectedValue(new Error("Document is 8495 × 5663 px, above this GPU's 8192 px texture limit."));
  const opened = createBlankDocument(20, 20, 'Smaller');
  const smallerVisit = vi.fn(async (_file: File, callback: () => Promise<unknown>) => callback());
  const apply = vi.fn(async () => opened);
  const actions = { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: visit,
    withTransientImageDocument: smallerVisit } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  const tile = result.current.view.tiles[0]!;
  await act(() => result.current.keepTile(tile.id));
  expect(result.current.view.tiles[0]?.smallerVersionAvailable).toBe(true);
  expect(result.current.view.tiles[0]?.note).toBe(COPY.smallerVersionMeaning("Document is 8495 × 5663 px, above this GPU's 8192 px texture limit."));
  expect(smallerVisit).not.toHaveBeenCalled();
  await act(() => result.current.keepAll());
  expect(smallerVisit).not.toHaveBeenCalled();
  await act(() => result.current.keepTile(tile.id));
  expect(storage.materialize).toHaveBeenCalledWith(project.documents[0]);
  expect(smallerVisit).toHaveBeenCalledExactlyOnceWith(expect.any(File), expect.any(Function), { allowTextureLimitResize: true });
  expect(apply).toHaveBeenCalledOnce();
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});

it('requires an explicit smaller-version choice for a linked photo after its texture-limit refusal', async () => {
  storage.available = Infinity;
  const file = new File(['photo'], 'linked.jpg', { type: 'image/jpeg' });
  const handle = { getFile: vi.fn(async () => file) } as unknown as FileSystemFileHandle;
  const linked = { ...project, documents: [{ ...project.documents[0]!, source: { kind: 'handle' as const, handle } }] };
  useLibraryStore.setState({ projects: [linked] });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 20, height: 20, close: vi.fn() })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(1600).fill(160) }) } as unknown as CanvasRenderingContext2D);
  const opened = createBlankDocument(20, 20, 'Smaller');
  const apply = vi.fn(async () => opened);
  const visit = vi.fn(async (_file: File, callback: () => Promise<unknown>, options?: { allowTextureLimitResize?: boolean }) => {
    if (!options?.allowTextureLimitResize) throw new Error('Image exceeds the 8192 px texture limit.');
    return callback();
  });
  const actions = { applyAskSetFullSize: apply, withTransientImageDocument: visit,
    withTransientLibrarySnapshotDocument: vi.fn() } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  const tile = result.current.view.tiles[0]!;
  expect(tile.status).toBe('ready');
  await act(() => result.current.keepTile(tile.id));
  expect(visit).toHaveBeenLastCalledWith(file, expect.any(Function), { allowTextureLimitResize: false });
  expect(result.current.view.tiles[0]?.smallerVersionAvailable).toBe(true);
  expect(apply).not.toHaveBeenCalled();
  await act(() => result.current.keepAll());
  expect(visit).toHaveBeenCalledTimes(1);
  await act(() => result.current.keepTile(tile.id));
  expect(visit).toHaveBeenLastCalledWith(file, expect.any(Function), { allowTextureLimitResize: true });
  expect(apply).toHaveBeenCalledOnce();
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});

it('marks unavailable framing as needing a check and excludes it from Keep All', async () => {
  const analyzed = await askPreparationWorkerClient.analyzeSetTile({ tileId: 'sample', width: 20, height: 20,
    rgba: new Uint8Array(1600).fill(160), needsCutout: true });
  if (!analyzed) throw new Error('Expected analysis');
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({ ...analyzed, matteConfidence: 'high' });
  const { SET_FRAMING_COPY } = await import('@/lib/automation/agent/creativePartner/setFramingCopy');
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockResolvedValue({
    previewWidth: 20, previewHeight: 20, afterPng: analyzed.beforePng, warmthScore: 0, brightnessScore: 0,
    framingIssue: SET_FRAMING_COPY.incompleteSubject,
  });
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('consistent white backgrounds, centered products, matching brightness')));
  expect(result.current.view.intent?.engineStepWords).toBeNull();
  expect(result.current.view.tiles).toHaveLength(3);
  for (const tile of result.current.view.tiles) {
    expect(tile.status).toBe('ready');
    expect(tile.matteConfidence).toBe('low');
    expect(tile.checked).toBe(false);
    expect(tile.note).toBe(SET_FRAMING_COPY.incompleteSubject);
  }
});

it('tracks live grid selection edits and prepares only the remaining selected photo', async () => {
  const fivePhotos: LibraryProject = {
    ...project,
    documents: Array.from({ length: 5 }, (_, i) => ({
      id: `photo-${i + 1}`,
      title: `Photo ${i + 1}`,
      width: 4000,
      height: 3000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i + 1}` },
    })),
  };
  useLibraryStore.setState({ projects: [fivePhotos], hubProjectId: fivePhotos.id });
  rememberProjectPhotoSelection(fivePhotos.id, ['photo-1', 'photo-2', 'photo-3', 'photo-4', 'photo-5']);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('Make it warmer')));
  expect(result.current.view.tiles.map(tile => tile.projectRefId)).toEqual(['photo-1', 'photo-2', 'photo-3', 'photo-4', 'photo-5']);
  expect(result.current.view.hasSelection).toBe(true);

  act(() => rememberProjectPhotoSelection(fivePhotos.id, []));
  expect(result.current.view.hasSelection).toBe(false);

  act(() => rememberProjectPhotoSelection(fivePhotos.id, ['photo-3']));
  expect(result.current.view.hasSelection).toBe(true);
  await act(() => result.current.startSetDraft(compile('Make it warmer')));
  expect(result.current.view.scope).toBe('selection');
  expect(result.current.view.tiles.map(tile => tile.projectRefId)).toEqual(['photo-3']);
});

it('retires a retained project set review when the target project changes and refuses Keep across projects', async () => {
  storage.available = Infinity;
  const projectB: LibraryProject = {
    id: 'project-b',
    name: 'Second shoot',
    createdAt: 2,
    updatedAt: 2,
    documents: [{
      id: 'b-photo-1',
      title: 'B Photo 1',
      width: 4000,
      height: 3000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 2,
      source: { kind: 'snapshot' as const, tileDocumentId: 'b-tile-1' },
    }],
  };
  useEditorStore.setState({ hubOpen: true, document: null });
  useLibraryStore.setState({ projects: [project, projectB], hubSection: 'projects', hubProjectId: project.id });
  useAgentWorkspaceStore.getState().openHubProjectAsk(project.id);

  const visit = vi.fn(async (_req: unknown, callback: () => Promise<unknown>) => callback());
  const apply = vi.fn(async () => createBlankDocument(20, 20, 'Kept'));
  const actions = {
    applyAskSetFullSize: apply,
    withTransientLibrarySnapshotDocument: visit,
  } as unknown as CanvasActions;

  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  expect(result.current.view.open).toBe(true);
  expect(result.current.view.projectId).toBe(project.id);
  expect(result.current.view.tiles).toHaveLength(3);

  // Synchronously switch target project right before Keep runs (before passive effects flush): Keep must refuse.
  await act(async () => {
    useLibraryStore.setState({ hubProjectId: projectB.id });
    useAgentWorkspaceStore.getState().openHubProjectAsk(projectB.id);
    await result.current.keepTile('photo-1');
    await result.current.keepAll();
  });

  expect(visit).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
  expect(result.current.view.open).toBe(false);
  expect(result.current.view.projectId).toBeNull();
  expect(result.current.view.tiles).toHaveLength(0);
});
