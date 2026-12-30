import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { libraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { openHubAskEntry } from '@/lib/shell/askEntryRouting';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { imageSizeLimitCopy } from '@/lib/platform/imageSizeLimitCopy';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { countAskSetOutcomes } from './askSetProgress';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_INSTRUCTIONS_COPY } from './askSetInstructions';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { ASK_SET_REVIEW_COPY as COPY, POINT_FIX_MISS_COPY } from './askSetReviewCopy';
import { SET_MATCH_COPY } from '@/ui/projects/consistency/setMatchCopy';
import { AskDocumentConversations, bindActiveAskDocumentConversations, bindAskPhotoLook } from './host/askDocumentConversations';
import { replanSetToneAdjustments, useAskSetController, type AskSetReplanTileData } from './useAskSetController';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';

const engineClient = vi.hoisted(() => ({ worker: null as GeneralImageWorkerPort | null }));
vi.mock('@/lib/automation/generalImage/client', async actual => {
  const mod = await actual<typeof import('@/lib/automation/generalImage/client')>();
  return {
    ...mod,
    createGeneralImageWorkerClient: (...args: Parameters<typeof mod.createGeneralImageWorkerClient>) =>
      engineClient.worker ?? mod.createGeneralImageWorkerClient(...args),
  };
});

const segmentation = vi.hoisted(() => ({
  face: null as FaceConfidenceGridV1 | null,
  cutout: null as null | ((source: { width: number; height: number; hint?: { point?: { x: number; y: number } | null } }) => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (source: { width: number; height: number }, _signal: unknown, _inference: unknown, options: { onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void }) => {
    options.onFaceGrid?.(segmentation.face);
    return segmentation.cutout?.(source) ?? null;
  },
}));

const storage = vi.hoisted(() => ({
  available: 0,
  size: { width: 20, height: 20 },
  materialize: vi.fn(),
  composite: null as null | ((id: string) => Uint8Array),
}));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: vi.fn(async (_project: string, ref: LibraryDocumentRef) => ref) }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: async () => ({
  loadProjectDocumentComposite: async (id: string) => ({
    width: storage.size.width,
    height: storage.size.height,
    data: storage.composite?.(id) ?? new Uint8Array(storage.size.width * storage.size.height * 4).fill(160),
  }),
  projectSnapshotStorageHeadroom: async () => storage.available,
  projectDocumentToFile: storage.materialize,
}) }));
const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 3 }, (_, i) => ({ id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` } })) };

beforeEach(() => {
  engineClient.worker = null;
  segmentation.face = null;
  segmentation.cutout = null;
  storage.composite = null;
  storage.size = { width: 20, height: 20 };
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
  // On a plain backdrop the flag may be wrong: the photo asks for the product instead of being skipped,
  // and nothing is drafted, included or kept until the person points to it.
  for (const tile of result.current.view.tiles) {
    expect(tile).toMatchObject({ skipped: false, checked: false, afterUrl: null, subjectReview: 'choose-product',
      pointRepairable: true, hasFace: true, note: COPY.noteChooseProductFace });
  }
  expect(countAskSetOutcomes(result.current.view.tiles)).toMatchObject({ drafts: 0, eligible: 0, subjectChoices: 3 });
});

it('still skips a face-flagged photo as a portrait where pointing cannot pick a product', async () => {
  segmentation.face = { grid: new Float32Array(256 * 256), portraitEvidence: true,
    preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: 20, sourceHeight: 20,
      padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };
  const analysis = await askPreparationWorkerClient.analyzeSetTile({ tileId: 'sample', width: 20, height: 20, rgba: texturedPhoto(120) });
  if (!analysis) throw new Error('Expected analysis');
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({ ...analysis, plainBackdrop: false });
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('put every product on white')));
  expect(result.current.view.tiles).toHaveLength(3);
  for (const tile of result.current.view.tiles) {
    expect(tile).toMatchObject({ skipped: true, checked: false, note: COPY.noteSkippedPortrait });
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
  it('refuses a stale engine confirmation before capturing a photo', async () => {
    const capture = vi.fn();
    generalImageSessionSetup.set({ pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000,
      pace: 'until-complete', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    generalImageConnection.paired({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready',
      provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
    const { result } = renderHook(() => useAskSetController({ actions: { generalImage: { capture } } as unknown as CanvasActions }));
    await act(() => result.current.startSetDraft(compile('replace the background with a beach')));
    await act(() => result.current.startEngine('stale-consent'));
    expect(capture).not.toHaveBeenCalled();
    expect(result.current.view.engineStarted).toBe(false);
    generalImageSessionSetup.clear();
  });
  it('sends a wish for photos that look alike to the project’s page, not to an engine', async () => {
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));
    rememberProjectPhotoSelection(project.id, project.documents.map(photo => photo.id));
    await act(() => result.current.startSetDraft(compile('match the light of all photos')));
    expect(reply).toHaveBeenCalledExactlyOnceWith(COPY.matchedInProject, false, expect.any(String));
  });
  it('leaves an engine-only set without drafts and lets the next request start a new on-device draft', async () => {
    const apply = vi.fn();
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: { applyAskSetFullSize: apply } as unknown as CanvasActions, onReply: reply }));
    rememberProjectPhotoSelection(project.id, project.documents.map(photo => photo.id));
    await act(() => result.current.startSetDraft(compile('replace the background with a beach')));
    expect(result.current.view.tiles.map(tile => [tile.status, tile.afterUrl, tile.checked, tile.note]))
      .toEqual(Array.from({ length: 3 }, () => ['needs-engine', null, false, '']));
    expect(reply).toHaveBeenCalledExactlyOnceWith(COPY.replyNeedsEngine(3), false, expect.any(String));
    await act(() => result.current.keepTile(result.current.view.tiles[0]!.id));
    expect(apply).not.toHaveBeenCalled();
    let handled: boolean | undefined;
    await act(async () => { handled = await result.current.handleFollowUp('make these brighter'); });
    expect(handled).toBe(false);
    await act(() => result.current.startSetDraft(compile('make these brighter')));
    expect(result.current.view.tiles.map(tile => [tile.status, tile.afterUrl, tile.checked]))
      .toEqual(Array.from({ length: 3 }, () => ['ready', 'blob:preview', true]));
  });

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
    await act(() => result.current.handleFollowUp('keep it'));
    expect(result.current.view.storageNotice).toBeNull();
    expect(result.current.view.tiles.every(tile => tile.status === 'kept')).toBe(true);
    expect(reply).toHaveBeenLastCalledWith(COPY.replyKeptSet(3, 3), false, expect.any(String),
      project.documents.map(ref => ({ projectId: project.id, photoId: ref.id })));
  });
});

it('steers all three draft tiles, narrows the undo to that turn, and preserves drafts for area requests', async () => {
  const reply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  const initial = result.current.view.tiles.map(tile => tile.warmthScore);
  await act(() => result.current.handleFollowUp('a bit less'));
  const less = result.current.view.tiles.map(tile => tile.warmthScore);
  expect(less.every((value, index) => value < initial[index]!)).toBe(true);
  await act(() => result.current.handleFollowUp('more'));
  expect(result.current.view.tiles.every((tile, index) => tile.warmthScore > initial[index]!)).toBe(true);
  await act(() => result.current.handleFollowUp('undo that'));
  expect(result.current.view.tiles.map(tile => tile.warmthScore)).toEqual(less);
  await act(() => result.current.handleFollowUp('only the left side'));
  expect(reply).toHaveBeenLastCalledWith(COPY.replyAreaOnOnePhoto, false);
  expect(result.current.view.tiles.every(tile => tile.status === 'ready' && tile.checked)).toBe(true);
});

it('adds "a lot brighter" to the drafts instead of dropping what they hold', async () => {
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  const warmer = result.current.view.tiles;
  let taken = false;
  await act(async () => { taken = await result.current.handleFollowUp('a lot brighter'); });
  expect(taken).toBe(true);
  // Warmth is measured on the brightened 8-bit picture, so it moves a little; dropped, it would be 0.
  result.current.view.tiles.forEach((tile, index) => {
    expect(tile.brightnessScore).toBeGreaterThan(warmer[index]!.brightnessScore * 1.1);
    expect(tile.warmthScore).toBeGreaterThan(warmer[index]!.warmthScore * 0.9);
  });
  // Adding only the half this device can do would drop the other half without a word.
  await act(async () => { taken = await result.current.handleFollowUp('sharper and remove my finger'); });
  expect(taken).toBe(false);
  // Measured from the photo as it came, so over a draft it would add its light twice.
  await act(async () => { taken = await result.current.handleFollowUp('clean it up'); });
  expect(taken).toBe(false);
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

it('waits for the exact kept History command to hydrate before reporting Undo', async () => {
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  const original = createBlankDocument(20, 20, 'Open photo');
  const editor = useEditorStore.getState();
  editor.setDocument(original);
  const session = editor.captureDocumentSession();
  useDocumentTabsStore.setState({ activeTabId: 'tab-1', tabs: [1, 2].map(i => ({ ...createEmptyDocumentTab(`tab-${i}`),
    kind: 'document' as const, title: `Photo ${i}`, session })) });
  const actions = { switchDocumentTab: vi.fn(), applyAskSetFullSize: vi.fn(async () => {
    const active = useEditorStore.getState();
    active.commitDocumentChange('Keep', original, { ...original, name: 'Kept photo' });
    return useEditorStore.getState().document;
  }), sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) })) } as unknown as CanvasActions;
  let release: () => void = () => {};
  const hydration = new Promise<void>(resolve => { release = resolve; });
  const undoExpectedCommand = vi.fn((command: Command) => ({ code: 'hydrating' as const, settled: hydration.then(async () => {
    const outcome = editor.undoExpectedCommand(command);
    return outcome.code === 'hydrating' ? outcome.settled : outcome;
  }) }));
  useEditorStore.setState({ undoExpectedCommand });
  try {
    const { result } = renderHook(() => useAskSetController({ actions }));
    await act(() => result.current.startSetDraft(compile('make all open photos warmer')));
    await act(() => result.current.keepTile('tab-1'));
    const command = useEditorStore.getState().history.undoStack.at(-1);
    expect(command).toBeDefined();
    let undo: Promise<void> = Promise.resolve();
    await act(async () => { undo = result.current.undoTile('tab-1'); });
    expect(undoExpectedCommand).toHaveBeenCalledExactlyOnceWith(command, { refusePendingEdits: true });
    expect(result.current.view.tiles[0]).toMatchObject({ status: 'kept', busyAction: 'undoing' });
    expect(useEditorStore.getState().history.undoStack).toEqual([command]);
    await act(async () => { release(); await undo; });
    expect(result.current.view.tiles[0]?.note).toBe('Undone');
    expect(result.current.view.tiles[0]?.note).toBe(COPY.noteUndone);
    expect(useEditorStore.getState().document).toBe(original);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  } finally {
    release();
    useEditorStore.setState({ undoExpectedCommand: editor.undoExpectedCommand });
  }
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

it('keeps a chosen review scope for later auto-scope requests until the person changes it, while explicit all-photos requests expand to the project', async () => {
  rememberProjectPhotoSelection(project.id, ['photo-1']);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make these consistent')));
  expect(result.current.view.scope).toBe('selection');
  await act(async () => result.current.changeScope('project'));
  expect(result.current.view.scope).toBe('project');
  await act(() => result.current.startSetDraft(compile('make these warmer')));
  expect(result.current.view.scope).toBe('project');
  expect(result.current.view.tiles).toHaveLength(3);
  await act(() => result.current.startSetDraft(compile('make selected photos brighter')));
  expect(result.current.view.scope).toBe('selection');
  await act(() => result.current.startSetDraft(compile('make these warmer')));
  expect(result.current.view.scope).toBe('selection');
  expect(result.current.view.tiles).toHaveLength(1);
  await act(() => result.current.startSetDraft(compile('make all the photos warmer')));
  expect(result.current.view.scope).toBe('project');
  expect(result.current.view.tiles).toHaveLength(3);
});

it('does not carry a chosen scope into another project', async () => {
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make these consistent')));
  await act(async () => result.current.changeScope('project'));
  const other = { ...project, id: 'other-project' };
  useLibraryStore.setState({ projects: [project, other], hubProjectId: other.id });
  rememberProjectPhotoSelection(other.id, ['photo-2']);
  await act(() => result.current.startSetDraft(compile('make these warmer')));
  expect(result.current.view.scope).toBe('selection');
  expect(result.current.view.tiles.map(tile => tile.id)).toEqual(['photo-2']);
});

it('uses the grid selection after explicitly reopening project Ask', async () => {
  const workspace = useAgentWorkspaceStore.getState();
  const { hubOpen } = useEditorStore.getState();
  const { hubSection } = useLibraryStore.getState();
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ hubSection: 'projects' });
  rememberProjectPhotoSelection(project.id, ['photo-1']);
  expect(openHubAskEntry(true, project.id)).toBe(true);
  const { result, unmount } = renderHook(() => useAskSetController({ actions: null }));
  try {
    await act(() => result.current.startSetDraft(compile('make these consistent')));
    await act(async () => result.current.changeScope('project'));
    expect(result.current.view.tiles).toHaveLength(3);
    act(() => result.current.close());

    act(() => {
      rememberProjectPhotoSelection(project.id, ['photo-2']);
      expect(openHubAskEntry(true, project.id)).toBe(true);
    });
    await act(() => result.current.startSetDraft(compile('make these warmer')));
    expect(result.current.view.scope).toBe('selection');
    expect(result.current.view.tiles.map(tile => tile.id)).toEqual(['photo-2']);
  } finally {
    unmount();
    useAgentWorkspaceStore.setState(workspace);
    useEditorStore.setState({ hubOpen });
    useLibraryStore.setState({ hubSection });
  }
});

it('sends preparation and follow-up replies to their request callbacks and button replies to separate actions', async () => {
  const actionReply = vi.fn();
  const draftReply = vi.fn();
  const skipReply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: null, onReply: actionReply }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer'), undefined, draftReply));
  expect(draftReply).toHaveBeenLastCalledWith(COPY.replyPreparedSet(countAskSetOutcomes(result.current.view.tiles), ''), true);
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

it('refuses a crop said with a new background and leaves the drafts already made as they are', async () => {
  const reply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer'), undefined, vi.fn()));
  const drafts = result.current.view.tiles.map(tile => tile.afterUrl);
  await act(() => result.current.startSetDraft({ ...compile('white background on all of them'), directAdjustmentWords: 'crop square' }, undefined, reply));
  expect(reply.mock.calls).toEqual([[COPY.replySetCropAlone, false]]);
  expect(result.current.view.tiles.map(tile => tile.afterUrl)).toEqual(drafts);
});

it('drafts a crop per photo, says where each sits, and reports no change for one already that shape', async () => {
  storage.size = { width: 60, height: 40 };
  storage.composite = () => new Uint8Array(60 * 40 * 4).fill(160);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('crop them all square'), undefined, vi.fn()));
  for (const tile of result.current.view.tiles) {
    expect(tile).toMatchObject({ status: 'ready', noChange: false, cropPlacement: 'center' });
    expect(tile.afterUrl).not.toBeNull();
    expect(tile.note).toContain(COPY.noteCropPlacement.center);
  }
  storage.size = { width: 40, height: 40 };
  storage.composite = () => new Uint8Array(40 * 40 * 4).fill(160);
  await act(() => result.current.startSetDraft(compile('crop them all square'), undefined, vi.fn()));
  for (const tile of result.current.view.tiles) expect(tile).toMatchObject({ noChange: true, afterUrl: null, checked: false, note: COPY.noteAlreadyShape });
});

it('hands Keep the reviewed size with the crop, so it cuts what the draft showed', async () => {
  storage.size = { width: 60, height: 40 };
  storage.composite = () => new Uint8Array(60 * 40 * 4).fill(160);
  storage.available = Infinity;
  const opened = createBlankDocument(60, 40, 'Photo');
  const apply = vi.fn(async () => opened);
  const actions = { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: async (_id: string, run: () => Promise<unknown>) => run() } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('crop them all square'), undefined, vi.fn()));
  await act(() => result.current.keepTile(result.current.view.tiles[0]!.id));
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ geometrySize: { width: 60, height: 40 },
    operations: [expect.objectContaining({ kind: 'crop', leftPixels: 10, rightPixels: 10, topPixels: 0, bottomPixels: 0 })] }));
});

it('never records a Keep that left the photo whole, whose Undo would take back an older step', async () => {
  storage.size = { width: 60, height: 40 };
  storage.composite = () => new Uint8Array(60 * 40 * 4).fill(160);
  storage.available = Infinity;
  const opened = createBlankDocument(60, 40, 'Photo');
  const actions = { applyAskSetFullSize: async () => opened, withTransientLibrarySnapshotDocument: async (_id: string, run: () => Promise<unknown>) => {
    useEditorStore.getState().setDocument(opened);
    return run();
  } } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('crop them all square'), undefined, vi.fn()));
  await act(() => result.current.keepTile(result.current.view.tiles[0]!.id));
  expect(result.current.view.tiles[0]).toMatchObject({ status: 'ready', note: COPY.noteAlreadyShape });
  expect(result.current.view.tiles[0]!.canUndo).not.toBe(true);
});

it('checks the project’s instructions again at Keep: a color draft made before a line was added is refused, a crop is not', async () => {
  storage.size = { width: 60, height: 40 };
  storage.composite = () => new Uint8Array(60 * 40 * 4).fill(160);
  storage.available = Infinity;
  const apply = vi.fn(async () => null);
  const actions = { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: async (_id: string, run: () => Promise<unknown>) => run() } as unknown as CanvasActions;
  const brief = { objective: '', keep: ['Keep label colors unchanged'], avoid: [], successChecks: [], updatedAt: 1 };
  const { result } = renderHook(() => useAskSetController({ actions }));
  for (const [words, calls, note] of [['make all photos warmer', 0, ASK_PROJECT_COPY.briefBlocked], ['crop them all square', 1, COPY.noteSaveFailed]] as const) {
    useLibraryStore.setState({ projects: [project] });
    await act(() => result.current.startSetDraft(compile(words), undefined, vi.fn()));
    useLibraryStore.setState({ projects: [{ ...project, brief }] });
    await act(() => result.current.keepTile(result.current.view.tiles[0]!.id));
    expect(apply).toHaveBeenCalledTimes(calls);
    expect(result.current.view.tiles[0]).toMatchObject({ status: 'ready', note });
  }
});

it('refuses a set the project’s instructions protect before a photo is read, and says what it could not check', async () => {
  const analyze = vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile');
  const brief = { objective: '', keep: ['Keep label colors unchanged'], avoid: ['harsh light'], successChecks: [], updatedAt: 1 };
  useLibraryStore.setState({ projects: [{ ...project, brief }] });
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  const reply = vi.fn();
  await act(() => result.current.startSetDraft(compile('make all photos warmer'), undefined, reply));
  expect(reply.mock.calls).toEqual([[ASK_PROJECT_COPY.briefBlocked, false]]);
  expect(analyze).not.toHaveBeenCalled();
  expect(result.current.view.tiles).toHaveLength(0);
  storage.size = { width: 60, height: 40 };
  await act(() => result.current.startSetDraft(compile('crop them all square'), undefined, reply));
  expect(reply.mock.lastCall![0]).toContain(`${ASK_SET_INSTRUCTIONS_COPY.colorsKept} Noted, not checked: “Avoid harsh light”.`);
  const follow = vi.fn();
  await act(() => result.current.handleFollowUp('make them warmer', () => follow));
  expect(follow.mock.calls).toEqual([[ASK_PROJECT_COPY.briefBlocked, false]]);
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
  expect(secondReply).toHaveBeenLastCalledWith(COPY.replyPreparedSet(countAskSetOutcomes(result.current.view.tiles), ''), true);
  await act(async () => { release(null); await first!; });
  expect(firstReply).toHaveBeenLastCalledWith(COPY.replyPreparationStopped, false);
});

it.each([
  "Document is 8495 × 5663 px, above this GPU's 8192 px texture limit.",
  'This device supports up to 8192 px per side. Try a smaller copy.',
  imageSizeLimitCopy('Document', 9_000, 6_000, 8_192),
])('requires the smaller-version action after a size refusal and never lets Keep All choose it (%s)', async (sizeError) => {
  storage.available = Infinity;
  storage.materialize.mockResolvedValue(new File(['pixels'], 'smaller.png', { type: 'image/png' }));
  const visit = vi.fn().mockRejectedValue(new Error(sizeError));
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
  expect(result.current.view.tiles[0]?.note).toBe(COPY.smallerVersionMeaning(COPY.deviceSizeLimit));
  expect(smallerVisit).not.toHaveBeenCalled();
  await act(() => result.current.keepAll());
  expect(smallerVisit).not.toHaveBeenCalled();
  await act(() => result.current.keepTile(tile.id));
  expect(storage.materialize).toHaveBeenCalledWith(project.documents[0]);
  expect(smallerVisit).toHaveBeenCalledExactlyOnceWith(expect.any(File), expect.any(Function), { allowTextureLimitResize: true, preserveHubOnOpen: true });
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
  expect(visit).toHaveBeenLastCalledWith(file, expect.any(Function), { allowTextureLimitResize: false, preserveHubOnOpen: true });
  expect(result.current.view.tiles[0]?.smallerVersionAvailable).toBe(true);
  expect(apply).not.toHaveBeenCalled();
  await act(() => result.current.keepAll());
  expect(visit).toHaveBeenCalledTimes(1);
  await act(() => result.current.keepTile(tile.id));
  expect(visit).toHaveBeenLastCalledWith(file, expect.any(Function), { allowTextureLimitResize: true, preserveHubOnOpen: true });
  expect(apply).toHaveBeenCalledOnce();
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});

it('marks unavailable framing as needing a check and excludes it from Keep All', async () => {
  const analyzed = await askPreparationWorkerClient.analyzeSetTile({ tileId: 'sample', width: 20, height: 20,
    rgba: new Uint8Array(1600).fill(160), needsCutout: true });
  if (!analyzed) throw new Error('Expected analysis');
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({ ...analyzed, matteConfidence: 'high', matteReason: null });
  segmentation.cutout = () => ({ alpha: new Uint8Array(400).fill(255), method: 'plain-background' });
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

/** Opaque, varied product-like pixels so tone matching measures a real subject luminance. */
function texturedPhoto(level: number): Uint8Array {
  const data = new Uint8Array(1600);
  for (let i = 0; i < 400; i += 1) {
    const wobble = ((i * 7) % 23) - 11;
    data[i * 4] = Math.max(0, Math.min(255, level + wobble));
    data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(level * 0.85) - wobble));
    data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(level * 0.7) + wobble));
    data[i * 4 + 3] = 255;
  }
  return data;
}

function distinctPreviewUrls() {
  let next = 0;
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { next += 1; return `blob:preview-${next}`; } static revokeObjectURL() {} });
}

function snapshotKeepActions() {
  const apply = vi.fn(
    async (_request: { readonly label: string; readonly operations: readonly { readonly kind: string }[] }) =>
      createBlankDocument(20, 20, 'Kept'),
  );
  const visit = vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback());
  return { apply, actions: { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions };
}

it('offers a project look only from compatible kept settings and retires the offer with the review', async () => {
  storage.available = Infinity;
  storage.composite = () => {
    const pixels = new Uint8Array(20 * 20 * 4);
    for (let y = 4; y < 16; y++) for (let x = 5; x < 14; x++) pixels.set([70, 80, 90, 255], (y * 20 + x) * 4);
    return pixels;
  };
  const { actions } = snapshotKeepActions();
  const save = await import('@/ui/projects/saveProjectEdit');
  vi.spyOn(save, 'saveProjectEdit').mockImplementation(async (_id, ref) => ({ ...ref, width: 20, height: 20 }));
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('put all products on white, fill 88% of the frame, 20 × 20')));
  expect(result.current.view.projectLook).toBeUndefined();
  await act(() => result.current.keepTile('photo-1'));
  expect(result.current.view.tiles[0]?.status).toBe('kept');
  const offer = result.current.view.projectLook;
  expect(offer?.settings).toMatchObject({ size: { width: 20, height: 20 }, background: '#ffffff', shadow: 'keep' });
  expect(offer?.settings.margin).toBeCloseTo(0.06);
  expect(offer?.samples.map(({ photo }) => photo.id)).toEqual(['photo-1', 'photo-2', 'photo-3']);
  expect(offer?.isCurrent()).toBe(true);
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  expect(offer?.isCurrent()).toBe(false);
  expect(result.current.view.projectLook).toBeUndefined();
});

it('refuses Keep until the set’s tone target is frozen, then keeps exactly the settled draft', async () => {
  storage.available = Infinity;
  storage.composite = id => texturedPhoto(id === 'tile-1' ? 50 : id === 'tile-2' ? 140 : 205);
  distinctPreviewUrls();
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const render = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (input, signal) => {
    if (render.mock.calls.length === 3) await gate;
    return realRender(input, signal);
  });
  const { apply, actions } = snapshotKeepActions();
  const { result } = renderHook(() => useAskSetController({ actions }));
  const intent = compile('make them all match each other');
  expect(intent.toneMatch).not.toBe('none');
  expect(intent.toneScope).toBe('whole-set');
  let drafting: Promise<void> = Promise.resolve();
  act(() => { drafting = result.current.startSetDraft(intent); });
  await waitFor(() => expect(result.current.view.tiles[1]?.status).toBe('ready'));
  expect(result.current.view.preparing).toBe(true);
  const provisionalUrl = result.current.view.tiles[1]!.afterUrl;

  await act(() => result.current.keepTile('photo-2'));
  await act(() => result.current.keepAll());
  expect(apply).not.toHaveBeenCalled();
  expect(result.current.view.tiles[1]?.status).toBe('ready');

  await act(async () => { release(); await drafting; });
  expect(result.current.view.preparing).toBe(false);
  // The median tile's provisional correction disappears when the final target settles.
  expect(provisionalUrl).toBeTruthy();
  expect(result.current.view.tiles[1]).toMatchObject({ noChange: true, afterUrl: null, checked: false });
  await act(() => result.current.keepTile('photo-2'));
  expect(apply).not.toHaveBeenCalled();
  const firstColor = texturedPhoto(50)[0];
  const settledOperations = render.mock.calls.filter(([input]) => input.rgba[0] === firstColor).at(-1)?.[0].operations;
  expect(settledOperations?.length).toBeGreaterThan(0);
  await act(() => result.current.keepTile('photo-1'));
  expect(apply).toHaveBeenCalledOnce();
  expect(apply.mock.calls[0]![0].operations).toEqual(settledOperations);
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});

it('leaves a kept tile untouched by the whole-set tone re-plan, toggles and follow-ups', async () => {
  const makeReplanTile = (id: string, exposureEv: number): AskSetReplanTileData => ({
    workingWidth: 20,
    workingHeight: 20,
    workingRgba: texturedPhoto(120),
    statsSample: null,
    statistics: null,
    cutout: null,
    toneAdjustment: { id, identity: false, exposureEv, wbGains: [1, 1, 1] },
    operations: [{ kind: 'exposure', exposureMilliEv: Math.round(exposureEv * 1000) }],
    undoDraftStack: [],
    steerWords: [],
  });
  const keptInternal = makeReplanTile('photo-1', 0.1);
  const readyInternal = makeReplanTile('photo-2', 0.1);
  const initialKeptOps = keptInternal.operations;
  const patched: string[] = [];
  const renderPreview = vi.fn(async () => ({ afterPng: new Uint8Array([9]), warmthScore: 0.1, brightnessScore: 0.4 }));
  const targetTone = (id: string) => ({ id, identity: false, exposureEv: 0.45, wbGains: [1.05, 1, 0.95] as const });

  await replanSetToneAdjustments({
    adjustments: new Map([['photo-1', targetTone('photo-1')], ['photo-2', targetTone('photo-2')]]),
    provisionalAdjustments: new Map([['photo-1', keptInternal.toneAdjustment!], ['photo-2', readyInternal.toneAdjustment!]]),
    internalMap: new Map([['photo-1', keptInternal], ['photo-2', readyInternal]]),
    isTileFrozen: id => id === 'photo-1',
    compiled: compile('make these consistent'),
    referenceProfile: null,
    signal: new AbortController().signal,
    renderPreview,
    makePngUrl: () => 'blob:replanned',
    patchTile: id => { patched.push(id); },
  });
  expect(keptInternal.toneAdjustment?.exposureEv).toBe(0.1);
  expect(keptInternal.operations).toBe(initialKeptOps);
  expect(readyInternal.toneAdjustment).toEqual(targetTone('photo-2'));
  expect(renderPreview).toHaveBeenCalledOnce();
  expect(patched).toEqual(['photo-2']);

  storage.available = Infinity;
  distinctPreviewUrls();
  const render = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview');
  const { apply, actions } = snapshotKeepActions();
  const reply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions, onReply: reply }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  await act(() => result.current.keepTile('photo-1'));
  const kept = result.current.view.tiles[0]!;
  expect(kept.status).toBe('kept');
  const rendersAfterKeep = render.mock.calls.length;

  act(() => result.current.toggleChecked('photo-1', true));
  act(() => result.current.toggleSkipTile('photo-1'));
  await act(() => result.current.handleFollowUp('make #1 brighter'));
  expect(reply).toHaveBeenLastCalledWith(COPY.replyKeptUnchanged([1]), false);
  await act(() => result.current.handleFollowUp('skip #1'));
  expect(reply).toHaveBeenLastCalledWith(COPY.replyKeptUnchanged([1]), false);
  await act(() => result.current.handleFollowUp('include #1'));
  expect(reply).toHaveBeenLastCalledWith(COPY.replyKeptUnchanged([1]), false);
  await act(() => result.current.handleFollowUp('make them all brighter'));
  await act(() => result.current.handleFollowUp('undo #1'));

  const after = result.current.view.tiles[0]!;
  expect(after.status).toBe('kept');
  expect(after.afterUrl).toBe(kept.afterUrl);
  expect(after.checked).toBe(false);
  expect(after.skipped).toBe(false);
  expect(after.note).toBe(COPY.noteUndoUnavailable);
  expect(render.mock.calls.length - rendersAfterKeep).toBe(2);
  expect(apply).toHaveBeenCalledOnce();
});

it('redoes a needs-check cutout from the pointed product and makes the draft ready without keeping it', async () => {
  distinctPreviewUrls();
  const sceneRgba = new Uint8Array(20 * 20 * 4);
  const productAlpha = new Uint8Array(20 * 20);
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      const i = y * 20 + x;
      const inside = x >= 6 && x < 14 && y >= 5 && y < 15;
      productAlpha[i] = inside ? 255 : 0;
      sceneRgba.set(inside ? [48, 40, 32, 255] : [236, 236, 238, 255], i * 4);
    }
  }
  storage.composite = () => sceneRgba.slice();

  const points: unknown[] = [];
  segmentation.cutout = source => {
    points.push(source.hint?.point ?? null);
    // Unguided contrast cutouts are low-confidence on whole-set review; a point-guided contrast cutout passes once checked.
    return { alpha: productAlpha.slice(), seedAlpha: productAlpha.slice(), method: 'contrast' as const };
  };
  const apply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: { applyAskSetFullSize: apply } as unknown as CanvasActions }));
  await act(() => result.current.startSetDraft(compile('put every product on white')));
  expect(result.current.view.tiles.every(tile => tile.matteConfidence === 'low' && !tile.checked)).toBe(true);
  // A plain backdrop is the scene where a click can vouch for one product, so the review offers it.
  expect(result.current.view.tiles.every(tile => tile.pointRepairable === true)).toBe(true);
  expect(points).toEqual([null, null, null]);
  const missed = result.current.view.tiles[2]!;

  act(() => result.current.stop());
  await act(() => result.current.fixTileAtPoint('photo-2', { x: 0.5, y: 0.5 }));
  expect(points.at(-1)).toEqual({ x: 0.5, y: 0.5 });
  const fixed = result.current.view.tiles[1]!;
  expect(fixed.status).toBe('ready');
  expect(fixed.matteConfidence).toBe('high');
  expect(fixed.checked).toBe(true);
  expect(fixed.productChosen).toBe(true);
  expect(fixed.subjectReview).toBeNull();
  expect(fixed.busyAction).toBeNull();
  expect(fixed.afterUrl).not.toBe(result.current.view.tiles[0]?.afterUrl);
  expect(fixed.note.endsWith(COPY.notePointFixed(''))).toBe(true);
  expect(apply).not.toHaveBeenCalled();
  expect(result.current.view.tiles[0]?.matteConfidence).toBe('low');

  // Clicking outside the product fails the point containment check and leaves the earlier draft untouched.
  await act(() => result.current.fixTileAtPoint('photo-3', { x: 0.05, y: 0.05 }));
  const stillLow = result.current.view.tiles[2]!;
  expect(stillLow.matteConfidence).toBe('low');
  expect(stillLow.afterUrl).toBe(missed.afterUrl);
  expect(stillLow.checked).toBe(false);
  expect(stillLow.note).toBe(POINT_FIX_MISS_COPY['not-found']);
  expect(stillLow.busyAction).toBeNull();
});

it('refuses point repair when the guided mask still holds two touching products or detects a face', async () => {
  const width = 40, height = 32;
  const twoProductsRgba = new Uint8Array(width * height * 4).fill(240);
  for (let i = 3; i < twoProductsRgba.length; i += 4) twoProductsRgba[i] = 255;
  const mergedAlpha = new Uint8Array(width * height);
  for (let y = 6; y < 26; y += 1) {
    for (let x = 6; x < 20; x += 1) {
      twoProductsRgba.set([212, 46, 40, 255], (y * width + x) * 4);
      mergedAlpha[y * width + x] = 255;
    }
    for (let x = 20; x < 34; x += 1) {
      twoProductsRgba.set([36, 140, 218, 255], (y * width + x) * 4);
      mergedAlpha[y * width + x] = 255;
    }
  }
  const widerProject: LibraryProject = {
    ...project,
    documents: project.documents.map(doc => ({ ...doc, width, height })),
  };
  useLibraryStore.setState({ projects: [widerProject], hubProjectId: widerProject.id });
  const actions = {
    sampleAskSetDocument: vi.fn(),
    applyAskSetFullSize: vi.fn(),
  } as unknown as CanvasActions;
  storage.size = { width, height };
  storage.composite = () => twoProductsRgba.slice();

  segmentation.cutout = () => ({ alpha: mergedAlpha.slice(), seedAlpha: mergedAlpha.slice(), method: 'contrast' as const });
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('put every product on white')));
  expect(result.current.view.tiles[0]?.matteConfidence).toBe('low');

  await act(() => result.current.fixTileAtPoint('photo-1', { x: 12 / width, y: 16 / height }));
  expect(result.current.view.tiles[0]?.note).toBe(POINT_FIX_MISS_COPY['more-than-one']);
  expect(result.current.view.tiles[0]?.matteConfidence).toBe('low');
  expect(result.current.view.tiles[0]?.checked).toBe(false);

  // Even when a clean single-product silhouette is returned, a detected face rejects point repair for product cutouts.
  const singleAlpha = new Uint8Array(width * height);
  const singleRgba = new Uint8Array(width * height * 4).fill(240);
  for (let i = 3; i < singleRgba.length; i += 4) singleRgba[i] = 255;
  for (let y = 6; y < 26; y += 1) {
    for (let x = 10; x < 30; x += 1) {
      singleRgba.set([48, 40, 32, 255], (y * width + x) * 4);
      singleAlpha[y * width + x] = 255;
    }
  }
  storage.composite = () => singleRgba.slice();
  segmentation.cutout = () => ({ alpha: singleAlpha.slice(), seedAlpha: singleAlpha.slice(), method: 'contrast' as const });
  await act(() => result.current.startSetDraft(compile('put every product on white')));
  expect(result.current.view.tiles[1]?.matteConfidence).toBe('low');

  segmentation.face = {
    grid: new Float32Array(256 * 256),
    portraitEvidence: true,
    preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: width, sourceHeight: height, padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
  };
  await act(() => result.current.fixTileAtPoint('photo-2', { x: 0.5, y: 0.5 }));
  expect(result.current.view.tiles[1]?.matteConfidence).toBe('low');
  expect(result.current.view.tiles[1]?.checked).toBe(false);
  expect(result.current.view.tiles[1]?.note).toBe(POINT_FIX_MISS_COPY.person);
});

it('keeps the preparing lock active on mixed local and engine requests until the tone target freezes', async () => {
  storage.available = Infinity;
  storage.composite = id => texturedPhoto(id === 'tile-1' ? 50 : id === 'tile-2' ? 140 : 205);
  distinctPreviewUrls();
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const render = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (input, signal) => {
    if (render.mock.calls.length === 3) await gate;
    return realRender(input, signal);
  });
  const { apply, actions } = snapshotKeepActions();
  const { result } = renderHook(() => useAskSetController({ actions }));
  const mixed = compile('Match brightness and put the products on a marble cafe table');
  expect(mixed.engineStepWords).toBeTruthy();
  expect(mixed.toneMatch).toBe('brightness');

  let drafting: Promise<void> = Promise.resolve();
  act(() => { drafting = result.current.startSetDraft({ ...mixed, toneScope: 'whole-set' }); });
  await waitFor(() => expect(result.current.view.tiles[1]?.status).toBe('ready'));
  expect(result.current.view.preparing).toBe(true);

  await act(() => result.current.keepTile('photo-2'));
  await act(() => result.current.keepAll());
  expect(apply).not.toHaveBeenCalled();

  await act(async () => { release(); await drafting; });
  expect(result.current.view.preparing).toBe(false);
  await act(() => result.current.keepTile('photo-1'));
  expect(apply).toHaveBeenCalledOnce();
});

it('round 11: Keep is refused while a follow-up or a draft Undo renders; the Keep after it publishes the draft with the words', async () => {
  storage.available = Infinity;
  distinctPreviewUrls();
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const { apply, actions } = snapshotKeepActions();
  const reply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions, onReply: reply }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));

  // 1. Targeted follow-up gated in worker: Keep during the await is refused with one line; nothing is published.
  let releaseAdjust: () => void = () => {};
  const adjustGate = new Promise<void>(resolve => { releaseAdjust = resolve; });
  const renderSpy = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementationOnce(async (input, signal) => {
    await adjustGate;
    return realRender(input, signal);
  });
  let adjusting: Promise<boolean> = Promise.resolve(false);
  act(() => { adjusting = result.current.handleFollowUp('make #1 brighter'); });
  await waitFor(() => expect(renderSpy).toHaveBeenCalledOnce());
  reply.mockClear();
  await act(() => result.current.keepTile('photo-1'));
  expect(apply).not.toHaveBeenCalled();
  expect(reply).toHaveBeenCalledWith(COPY.replyChangeInProgress, false);
  expect(result.current.view.tiles[0]!.status).toBe('ready');
  await act(async () => { releaseAdjust(); await adjusting; });
  await act(() => result.current.keepTile('photo-1'));
  expect(apply).toHaveBeenCalledOnce();
  expect(apply.mock.calls[0]![0].operations.some((op: { kind?: string }) => op.kind === 'exposure')).toBe(true);
  expect(result.current.view.tiles[0]).toMatchObject({ status: 'kept', note: COPY.noteKeptProject });

  // 2. Draft Undo gated in worker: Keep during the await is refused; the Keep after it publishes the undone draft.
  renderSpy.mockRestore();
  await act(() => result.current.handleFollowUp('make #3 brighter'));
  let releaseUndo: () => void = () => {};
  const undoGate = new Promise<void>(resolve => { releaseUndo = resolve; });
  const undoRenderSpy = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementationOnce(async (input, signal) => {
    await undoGate;
    return realRender(input, signal);
  });
  let undoingDraft: Promise<boolean> = Promise.resolve(false);
  act(() => { undoingDraft = result.current.handleFollowUp('undo #3'); });
  await waitFor(() => expect(undoRenderSpy).toHaveBeenCalledOnce());
  await act(() => result.current.keepTile('photo-3'));
  expect(apply).toHaveBeenCalledOnce();
  await act(async () => { releaseUndo(); await undoingDraft; });
  await act(() => result.current.keepTile('photo-3'));
  expect(apply).toHaveBeenCalledTimes(2);
  expect(apply.mock.calls[1]![0].operations.some((op: { kind?: string }) => op.kind === 'exposure')).toBe(false);
  expect(result.current.view.tiles[2]).toMatchObject({ status: 'kept', note: COPY.noteKeptProject });
});

it('round 11: Keep clicked while a whole-set follow-up renders is refused, so every photo takes the words', async () => {
  storage.available = Infinity;
  distinctPreviewUrls();
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const { apply, actions } = snapshotKeepActions();
  const reply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions, onReply: reply }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));

  let releaseFirst: () => void = () => {};
  const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
  const renderSpy = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview');
  renderSpy.mockImplementationOnce(async (input, signal) => {
    await firstGate;
    return realRender(input, signal);
  });

  let wholeAdjust: Promise<boolean> = Promise.resolve(false);
  act(() => { wholeAdjust = result.current.handleFollowUp('make them all brighter'); });
  await waitFor(() => expect(renderSpy).toHaveBeenCalledOnce());
  await act(() => result.current.keepTile('photo-2'));
  expect(result.current.view.tiles[1]?.status).toBe('ready');
  expect(apply).not.toHaveBeenCalled();
  await act(async () => { releaseFirst(); await wholeAdjust; });
  expect(renderSpy).toHaveBeenCalledTimes(3);
  expect(reply).toHaveBeenLastCalledWith(COPY.replyAdjustedTiles([1, 2, 3], 'make it brighter'), true);
});

it('preserves kept records across scope changes and completes a Keep → Undo → re-plan round trip', async () => {
  storage.available = Infinity;
  storage.composite = id => texturedPhoto(id === 'tile-1' ? 55 : id === 'tile-2' ? 140 : 205);
  distinctPreviewUrls();
  const saveMod = await import('@/ui/projects/saveProjectEdit');
  let saveCounter = 0;
  vi.spyOn(saveMod, 'saveProjectEdit').mockImplementation(async (projId, beforeRef) => {
    saveCounter += 1;
    const prevTileId = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'handle';
    const savedRef: LibraryDocumentRef = {
      ...beforeRef,
      revisionAtAdd: saveCounter,
      source: { kind: 'snapshot', tileDocumentId: `${prevTileId}-kept-${saveCounter}` },
      versions: [
        ...(beforeRef.versions ?? []),
        {
          id: `ver-${beforeRef.id}-${saveCounter}`,
          savedAt: 10 + saveCounter,
          tileDocumentId: prevTileId,
          estimatedBytes: 1600,
          revisionAtSave: 0,
          title: beforeRef.title,
          width: beforeRef.width,
          height: beforeRef.height,
          layerCount: 1,
        },
      ],
    };
    useLibraryStore.setState(state => ({
      projects: state.projects.map(p =>
        p.id === projId
          ? { ...p, updatedAt: 10 + saveCounter, documents: p.documents.map(d => (d.id === beforeRef.id ? savedRef : d)) }
          : p,
      ),
    }));
    return savedRef;
  });
  const libraryDb = await import('@/lib/library/libraryDb');
  vi.spyOn(libraryDb, 'mutateProjectTileReferences').mockImplementation(async (projId, transform) => {
    const current = useLibraryStore.getState().projects.find(p => p.id === projId);
    if (!current) return { status: 'missing' as const };
    const next = transform(current);
    if (!next || next === current) return { status: 'no-op' as const, project: current };
    useLibraryStore.setState(state => ({
      projects: state.projects.map(p => (p.id === projId ? next : p)),
    }));
    return { status: 'changed' as const, project: next };
  });

  const { apply, actions } = snapshotKeepActions();
  const renderSpy = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview');
  const { result } = renderHook(() => useAskSetController({ actions }));

  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  await act(() => result.current.keepTile('photo-1'));
  const keptTile1 = result.current.view.tiles[0]!;
  expect(keptTile1.status).toBe('kept');
  expect(keptTile1.canUndo).toBe(true);
  const keptUrl1 = keptTile1.afterUrl;
  expect(useLibraryStore.getState().projects[0]?.documents[0]?.source).toEqual({
    kind: 'snapshot',
    tileDocumentId: 'tile-1-kept-1',
  });

  // Changing scope to a selection containing the kept photo keeps its Undo receipt and never redrafts the saved version.
  rememberProjectPhotoSelection(project.id, ['photo-1', 'photo-2']);
  renderSpy.mockClear();
  await act(async () => result.current.changeScope('selection'));
  await waitFor(() => expect(result.current.view.preparing).toBe(false));
  expect(result.current.view.tiles.map(t => t.id)).toEqual(['photo-1', 'photo-2']);
  expect(result.current.view.tiles[0]?.status).toBe('kept');
  expect(result.current.view.tiles[0]?.canUndo).toBe(true);
  expect(result.current.view.tiles[0]?.afterUrl).toBe(keptUrl1);
  // Only photo-2 was rendered during the scope change; photo-1 stayed frozen.
  expect(renderSpy).toHaveBeenCalledOnce();

  // Undo restores photo-1's original head in the project and returns the tile to ready.
  await act(() => result.current.undoTile('photo-1'));
  expect(result.current.view.tiles[0]?.status).toBe('ready');
  expect(result.current.view.tiles[0]?.canUndo).toBe(false);
  expect(result.current.view.tiles[0]?.note).toBe(COPY.noteUndone);
  expect(useLibraryStore.getState().projects[0]?.documents[0]?.source).toEqual({
    kind: 'snapshot',
    tileDocumentId: 'tile-1',
  });

  // Subsequent re-plan back to the whole project re-plans photo-1 cleanly alongside the rest of the set.
  renderSpy.mockClear();
  await act(async () => result.current.changeScope('project'));
  await waitFor(() => expect(result.current.view.preparing).toBe(false));
  expect(result.current.view.tiles.every(t => t.status === 'ready' && t.checked)).toBe(true);
  expect(result.current.view.tiles[0]?.afterUrl).not.toBe(keptUrl1);
  expect(renderSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(apply).toHaveBeenCalledOnce();
});

it('refuses a project Keep while the photo is open in another tab and leaves the photo as it was', async () => {
  storage.available = Infinity;
  distinctPreviewUrls();
  const lock = await import('@/lib/library/projectPhotoOpenLock');
  const { PROJECT_PHOTO_TAB_COPY } = await import('@/lib/library/projectPhotoTabCopy');
  const gate = vi.spyOn(lock, 'withProjectPhotoWrite').mockResolvedValue('open-in-other-tab');
  const saveMod = await import('@/ui/projects/saveProjectEdit');
  const save = vi.spyOn(saveMod, 'saveProjectEdit');
  const before = useLibraryStore.getState().projects[0]?.documents[0];
  const { actions } = snapshotKeepActions();
  const { result } = renderHook(() => useAskSetController({ actions }));

  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  await act(() => result.current.keepTile('photo-1'));

  expect(gate).toHaveBeenCalledWith(project.id, 'photo-1', expect.any(Function));
  expect(save).not.toHaveBeenCalled();
  expect(result.current.view.tiles[0]?.status).not.toBe('kept');
  expect(result.current.view.tiles[0]?.note).toBe(PROJECT_PHOTO_TAB_COPY['open-in-other-tab']);
  expect(useLibraryStore.getState().projects[0]?.documents[0]).toBe(before);
});

it('refuses a project Undo while the photo is open in another tab and keeps the Undo available', async () => {
  storage.available = Infinity;
  distinctPreviewUrls();
  const saveMod = await import('@/ui/projects/saveProjectEdit');
  vi.spyOn(saveMod, 'saveProjectEdit').mockImplementation(async (projId, beforeRef) => {
    const prevTileId = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'handle';
    const savedRef: LibraryDocumentRef = { ...beforeRef, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: `${prevTileId}-kept` },
      versions: [...(beforeRef.versions ?? []), { id: `ver-${beforeRef.id}`, savedAt: 11, tileDocumentId: prevTileId, estimatedBytes: 1600, revisionAtSave: 0 }] };
    useLibraryStore.setState(state => ({ projects: state.projects.map(p => p.id === projId
      ? { ...p, updatedAt: 11, documents: p.documents.map(d => (d.id === beforeRef.id ? savedRef : d)) } : p) }));
    return savedRef;
  });
  const libraryDb = await import('@/lib/library/libraryDb');
  const mutate = vi.spyOn(libraryDb, 'mutateProjectTileReferences');
  const lock = await import('@/lib/library/projectPhotoOpenLock');
  const { PROJECT_PHOTO_TAB_COPY } = await import('@/lib/library/projectPhotoTabCopy');
  const { actions } = snapshotKeepActions();
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  await act(() => result.current.keepTile('photo-1'));
  expect(result.current.view.tiles[0]?.status).toBe('kept');
  const kept = useLibraryStore.getState().projects[0]?.documents[0];

  const gate = vi.spyOn(lock, 'withProjectPhotoWrite').mockResolvedValue('peer-tab');
  await act(() => result.current.undoTile('photo-1'));

  expect(gate).toHaveBeenCalledWith(project.id, 'photo-1', expect.any(Function));
  expect(mutate).not.toHaveBeenCalled();
  expect(result.current.view.tiles[0]?.status).toBe('kept');
  expect(result.current.view.tiles[0]?.canUndo).toBe(true);
  expect(result.current.view.tiles[0]?.note).toBe(PROJECT_PHOTO_TAB_COPY['peer-tab']);
  expect(useLibraryStore.getState().projects[0]?.documents[0]).toBe(kept);
});

it('round 11: Stop stops a running "undo that" over kept photos; at most the write in flight completes', async () => {
  storage.available = Infinity;
  distinctPreviewUrls();
  const saveMod = await import('@/ui/projects/saveProjectEdit');
  vi.spyOn(saveMod, 'saveProjectEdit').mockImplementation(async (projId, beforeRef) => {
    const prevTileId = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'handle';
    const savedRef: LibraryDocumentRef = { ...beforeRef, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: `${prevTileId}-kept` },
      versions: [...(beforeRef.versions ?? []), { id: `ver-${beforeRef.id}`, savedAt: 11, tileDocumentId: prevTileId, estimatedBytes: 1600, revisionAtSave: 0 }] };
    useLibraryStore.setState(state => ({ projects: state.projects.map(p => p.id === projId
      ? { ...p, updatedAt: 11, documents: p.documents.map(d => (d.id === beforeRef.id ? savedRef : d)) } : p) }));
    return savedRef;
  });
  const libraryDb = await import('@/lib/library/libraryDb');
  const mutate = vi.spyOn(libraryDb, 'mutateProjectTileReferences');
  const { actions } = snapshotKeepActions();
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  await act(() => result.current.keepAll());
  expect(result.current.view.tiles.map(tile => tile.status)).toEqual(['kept', 'kept', 'kept']);
  mutate.mockClear();
  let turn!: Promise<boolean>;
  act(() => {
    turn = result.current.handleFollowUp('undo that');
    result.current.stop();
  });
  await act(async () => { await turn; });
  expect(mutate.mock.calls.length).toBeLessThanOrEqual(1);
});

it('binds Keep All to its original review and tile revision when a replacement request arrives mid-batch', async () => {
  storage.available = Infinity;
  distinctPreviewUrls();
  const saveMod = await import('@/ui/projects/saveProjectEdit');
  let releaseFirstSave: () => void = () => {};
  const saveGate = new Promise<void>(resolve => { releaseFirstSave = resolve; });
  const saveSpy = vi.spyOn(saveMod, 'saveProjectEdit').mockImplementationOnce(async (_projId, ref) => {
    await saveGate;
    return ref;
  });

  const { apply, actions } = snapshotKeepActions();
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));

  let batchKeeping: Promise<void> = Promise.resolve();
  act(() => { batchKeeping = result.current.keepAll(); });
  await waitFor(() => expect(saveSpy).toHaveBeenCalledOnce());
  expect(apply).toHaveBeenCalledOnce();
  expect(apply.mock.calls[0]![0].label).toBe('warmer');

  // While photo-1 is mid-save selected to keep, a replacement Ask request rebuilds the same tile IDs.
  await act(() => result.current.startSetDraft(compile('make all photos cooler')));
  expect(result.current.view.intent?.summaryLabel).toBe('cooler');
  expect(result.current.view.tiles.every(t => t.status === 'ready')).toBe(true);

  await act(async () => { releaseFirstSave(); await batchKeeping; });
  // Keep All stops instead of publishing photo-2 or photo-3 with old 'warmer' label + new 'cooler' operations,
  // and does not mark the replacement cooler tiles as kept.
  expect(apply).toHaveBeenCalledOnce();
  expect(result.current.view.tiles.every(t => t.status === 'ready')).toBe(true);
});

it('binds 100% inspection and point repair to the prepared source revision and refuses stale clicks when the source changed', async () => {
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  const width = 24, height = 24;
  const sceneRgba = new Uint8Array(width * height * 4).fill(238);
  for (let i = 3; i < sceneRgba.length; i += 4) sceneRgba[i] = 255;
  const productAlpha = new Uint8Array(width * height);
  for (let y = 6; y < 18; y += 1) {
    for (let x = 7; x < 17; x += 1) {
      sceneRgba.set([46, 38, 32, 255], (y * width + x) * 4);
      productAlpha[y * width + x] = 255;
    }
  }
  segmentation.cutout = () => ({ alpha: productAlpha.slice(), seedAlpha: productAlpha.slice(), method: 'contrast' as const });

  const doc1 = createBlankDocument(width, height, 'Tab 1');
  const doc2 = createBlankDocument(width, height, 'Tab 2');
  useEditorStore.setState({ document: doc1 });
  const sess1 = useEditorStore.getState().captureDocumentSession();
  useEditorStore.setState({ document: doc2 });
  const sess2 = useEditorStore.getState().captureDocumentSession();
  useEditorStore.setState({ document: doc1 });
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [
      { ...createEmptyDocumentTab('tab-1'), kind: 'document' as const, title: 'Tab 1', session: sess1 },
      { ...createEmptyDocumentTab('tab-2'), kind: 'document' as const, title: 'Tab 2', session: sess2 },
    ],
  });

  const inspectPair = vi.fn(async () => ({
    width,
    height,
    beforeWidth: width,
    beforeHeight: height,
    beforePng: new Uint8Array([1, 2, 3]),
    afterPng: new Uint8Array([4, 5, 6]),
  }));
  const actions = {
    sampleAskSetDocument: vi.fn(async () => ({ width, height, data: sceneRgba.slice() })),
    inspectAskSetFullSize: inspectPair,
    switchDocumentTab: vi.fn(),
    applyAskSetFullSize: vi.fn(),
  } as unknown as CanvasActions;

  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('put all open photos on white')));
  expect(result.current.view.tiles.every(t => t.matteConfidence === 'low')).toBe(true);

  // Unchanged source on tab-2 inspects cleanly and repairs at the pointed coordinate.
  await act(() => result.current.inspectTile100('tab-2'));
  expect(result.current.view.inspection?.error).toBeNull();
  expect(result.current.view.inspection?.beforeUrl).toBeTruthy();
  await act(() => result.current.fixTileAtPoint('tab-2', { x: 0.5, y: 0.5 }));
  expect(result.current.view.tiles[1]?.matteConfidence).toBe('high');

  // Rotate/edit tab-1 after preparation so its live document revision and dimensions no longer match cached pixels.
  useEditorStore.setState({ document: { ...doc1, width: height, height: width, revision: doc1.revision + 1 } });
  inspectPair.mockClear();
  await act(() => result.current.inspectTile100('tab-1'));
  expect(inspectPair).not.toHaveBeenCalled();
  expect(result.current.view.inspection?.beforeUrl).toBeNull();
  expect(result.current.view.inspection?.error).toBe(ASK_SET_COPY.changed);

  await act(() => result.current.fixTileAtPoint('tab-1', { x: 0.5, y: 0.5 }));
  expect(result.current.view.tiles[0]?.matteConfidence).toBe('low');
  expect(result.current.view.tiles[0]?.checked).toBe(false);
  expect(result.current.view.tiles[0]?.note).toBe(ASK_SET_COPY.changed);

  await act(() => result.current.keepTile('tab-1'));
  expect(actions.applyAskSetFullSize).not.toHaveBeenCalled();
  expect(result.current.view.tiles[0]?.note).toBe(ASK_SET_COPY.changed);
});

it('lets a project set wait when the target project changes, and refuses a Keep pressed across projects', async () => {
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
  // It is drawn nowhere and hears nothing over there, and a new wish is told where the drafts are.
  expect(result.current.view.outOfScope).toBe(true);
  expect(result.current.takesWords('make #2 cooler')).toBe(false);
  expect(result.current.waitingLine()).toBe(`Ask still has 3 drafts in ${project.name}. Keep or discard them there first.`);

  await act(async () => {
    useLibraryStore.setState({ hubProjectId: project.id });
    useAgentWorkspaceStore.getState().openHubProjectAsk(project.id);
  });
  expect(result.current.view.outOfScope).toBe(false);
  expect(result.current.waitingLine()).toBeNull();
  expect(result.current.view.tiles.map(tile => tile.status)).toEqual(['ready', 'ready', 'ready']);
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

it('drafts a project set whose stored thumbnails cannot be read, leaving only the before image empty', async () => {
  const unreadable = { ...project, documents: project.documents.map(doc => ({ ...doc, thumbnail: libraryThumbnailReference(project.id, doc.id, 'rev') })) };
  useLibraryStore.setState({ projects: [unreadable], hubProjectId: unreadable.id });
  vi.stubGlobal('indexedDB', { open() { throw new Error('Storage is blocked.'); } });
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make these consistent')));
  expect(result.current.view.tiles).toHaveLength(3);
  expect(result.current.view.tiles.every(tile => tile.status === 'ready')).toBe(true);
});

it.each(['Keep', 'Undo'] as const)('restores an open project photo and its exact prior History when Ask %s runs out of storage', async operation => {
  const doc = createBlankDocument(20, 20, 'Photo 1');
  useEditorStore.getState().setDocument(doc);
  useEditorStore.setState(state => ({ history: { ...state.history, maxDepth: 1 }, hubOpen: false }));
  useEditorStore.getState().commitDocumentChange('Existing edit', doc, { ...doc, name: 'Edited photo' });
  const before = useEditorStore.getState();
  rememberProjectDocumentLink(doc.id, { projectId: project.id, refId: 'photo-1' });
  useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab('open-photo'), title: doc.name,
    session: before.captureDocumentSession() }], activeTabId: 'open-photo' });
  const saveMod = await import('@/ui/projects/saveProjectEdit');
  const quota = new DOMException('Injected quota refusal.', 'QuotaExceededError');
  const save = vi.spyOn(saveMod, 'saveProjectEdit');
  if (operation === 'Keep') save.mockRejectedValueOnce(quota);
  else save.mockImplementationOnce(async (_projectId, ref) => {
    const kept: LibraryDocumentRef = {
      ...ref, source: { kind: 'snapshot', tileDocumentId: 'kept-tile', fidelity: 'editable' },
      versions: [{ id: 'original-version', savedAt: 1, tileDocumentId: 'tile-1', estimatedBytes: 1600, revisionAtSave: 0 }],
    };
    useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.map(row => row.id === ref.id ? kept : row) }] });
    return kept;
  });
  const apply: NonNullable<CanvasActions['applyAskSetFullSize']> = async request => {
    const editor = useEditorStore.getState();
    expect(editor.document).toBe(before.document);
    const source = editor.document!;
    editor.commitCompletedDocumentResourceCommand('Ask edit', source, { ...source, name: 'Would be kept' },
      () => undefined, () => undefined, undefined, 0, request.mutation);
    return useEditorStore.getState().document;
  };
  const actions = { switchDocumentTab: vi.fn(), applyAskSetFullSize: vi.fn(apply),
    sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(150) })) } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  await act(() => result.current.keepTile('photo-1'));
  expect(save).toHaveBeenCalledOnce();
  const stateAtRefusal = operation === 'Undo' ? useEditorStore.getState() : before;
  const storedAtRefusal = operation === 'Undo' ? useLibraryStore.getState().projects[0] : project;
  if (operation === 'Undo') {
    expect(result.current.view.tiles.find(tile => tile.id === 'photo-1')).toMatchObject({ status: 'kept', canUndo: true });
    const command = stateAtRefusal.history.undoStack.at(-1)!;
    let resident = false;
    const hydrate = vi.fn(async () => { resident = true; return true; });
    command.spill = { canSpill: () => false, residentMemoryBytes: () => 0, needsHydration: () => !resident,
      beginSpill: async () => false, hydrate };
    const db = await import('@/lib/library/libraryDb');
    vi.spyOn(db, 'mutateProjectTileReferences').mockImplementationOnce(async (_id, transform) => {
      expect(transform(storedAtRefusal!)).toBeTruthy();
      expect(useEditorStore.getState().document).toBe(before.document);
      throw quota;
    });
    await act(() => result.current.undoTile('photo-1'));
    expect(hydrate).toHaveBeenCalledOnce();
  }
  expect(result.current.view.tiles.find(tile => tile.id === 'photo-1')).toMatchObject({
    status: operation === 'Undo' ? 'kept' : 'ready',
    note: expect.stringMatching(/(?:this photo was not kept|Undo was not done)\..*Projects.*about [\d.]+ [KMG]?B needed/u),
  });
  expect(useLibraryStore.getState().projects[0]).toBe(storedAtRefusal);
  expect(useEditorStore.getState().document).toBe(stateAtRefusal.document);
  expect(useEditorStore.getState().history).toBe(stateAtRefusal.history);
  expect(useEditorStore.getState().dirty).toBe(stateAtRefusal.dirty);
});

it('Undo of a set Keep still works after a layer was hidden, and leaves that layer hidden', async () => {
  const doc = createBlankDocument(20, 20, 'Photo 1');
  useEditorStore.getState().setDocument(doc);
  useEditorStore.setState({ hubOpen: false });
  rememberProjectDocumentLink(doc.id, { projectId: project.id, refId: 'photo-1' });
  useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab('open-photo'), title: doc.name,
    session: useEditorStore.getState().captureDocumentSession() }], activeTabId: 'open-photo' });
  const saveMod = await import('@/ui/projects/saveProjectEdit');
  vi.spyOn(saveMod, 'saveProjectEdit').mockImplementationOnce(async (_projectId, ref) => {
    const kept: LibraryDocumentRef = {
      ...ref, source: { kind: 'snapshot', tileDocumentId: 'kept-tile', fidelity: 'editable' },
      versions: [{ id: 'original-version', savedAt: 1, tileDocumentId: 'tile-1', estimatedBytes: 1600, revisionAtSave: 0 }],
    };
    useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.map(row => row.id === ref.id ? kept : row) }] });
    return kept;
  });
  const db = await import('@/lib/library/libraryDb');
  vi.spyOn(db, 'mutateProjectTileReferences').mockImplementationOnce(async (_id, transform, _reason, _now, _a, _b, onCommit) => {
    const next = (await transform(useLibraryStore.getState().projects[0]!))!;
    onCommit?.(true);
    return { status: 'changed' as const, project: next };
  });
  const apply: NonNullable<CanvasActions['applyAskSetFullSize']> = async request => {
    const editor = useEditorStore.getState();
    const source = editor.document!;
    editor.commitCompletedDocumentResourceCommand('Ask edit', source, { ...source, name: 'Kept photo' },
      () => undefined, () => undefined, undefined, 0, request.mutation);
    return useEditorStore.getState().document;
  };
  const actions = { switchDocumentTab: vi.fn(), applyAskSetFullSize: vi.fn(apply),
    sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(150) })) } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  await act(() => result.current.keepTile('photo-1'));
  expect(useEditorStore.getState().document!.name).toBe('Kept photo');
  const layerId = doc.layers[0]!.id;
  act(() => useEditorStore.getState().setLayerVisibility(layerId, false, false));

  await act(() => result.current.undoTile('photo-1'));

  expect(result.current.view.tiles.find(tile => tile.id === 'photo-1')).toMatchObject({ status: 'ready', canUndo: false });
  expect(useEditorStore.getState().document).toMatchObject({ name: 'Photo 1', layers: [{ id: layerId, visible: false }] });
  expect(useLibraryStore.getState().projects[0]!.documents[0]!.source).toMatchObject({ tileDocumentId: 'tile-1' });
});

it('resolves editor-mode set requests to the whole project when only the open photo tile is selected', async () => {
  const openDoc = createBlankDocument(20, 20, 'Photo 1');
  rememberProjectDocumentLink(openDoc.id, { projectId: project.id, refId: 'photo-1' });
  useEditorStore.setState({ document: openDoc, hubOpen: false });
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null });
  // Double-clicking a tile in ProjectDetail leaves that 1 open photo selected.
  rememberProjectPhotoSelection(project.id, ['photo-1']);
  const actions = {
    sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(150) })),
  } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));

  const consistentIntent = readAskSetRequest('make all the photos consistent on a pure white background', {
    hasOpenDocument: true,
    availableSetCount: 3,
  })!;
  await act(() => result.current.startSetDraft(consistentIntent));
  expect(result.current.view.scope).toBe('project');
  expect(result.current.view.tiles).toHaveLength(3);

  // Even an auto-scope set phrase ("make these consistent") ignores the 1-tile open-photo selection in editor mode.
  const autoIntent = readAskSetRequest('make these consistent', {
    hasOpenDocument: true,
    availableSetCount: 3,
  })!;
  await act(() => result.current.startSetDraft(autoIntent));
  expect(result.current.view.scope).toBe('project');
  expect(result.current.view.tiles).toHaveLength(3);
});

it('applies the current photo’s reusable look across the whole project on "do this to all of them" and refuses cleanly when no edit exists', async () => {
  const openDoc = createBlankDocument(20, 20, 'Photo 1');
  rememberProjectDocumentLink(openDoc.id, { projectId: project.id, refId: 'photo-1' });
  useEditorStore.setState({ document: openDoc, hubOpen: false });
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null });
  rememberProjectPhotoSelection(project.id, ['photo-1']);
  const actions = {
    sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(150) })),
  } as unknown as CanvasActions;
  const reply = vi.fn();
  const conversations = new AskDocumentConversations();
  bindActiveAskDocumentConversations(conversations);
  try {
    const { result } = renderHook(() => useAskSetController({ actions, onReply: reply }));
    const reuseIntent = readAskSetRequest('do this to all of them', {
      hasOpenDocument: true,
      availableSetCount: 3,
    })!;
    expect(reuseIntent.reuseCurrentLook).toBe(true);

    // Without any prior edit, no engine-only sheet opens.
    await act(() => result.current.startSetDraft(reuseIntent));
    expect(result.current.view.open).toBe(false);
    expect(reply).toHaveBeenLastCalledWith(COPY.noReusableEdit, false, expect.any(String));

    // With a drafted/kept edit on the current photo, "do this to all of them" drafts across all 3 project photos.
    const conv = conversations.visit(openDoc.id);
    conv.draftLook = bindAskPhotoLook(openDoc, 'draft', ['brighten it'], [{ kind: 'exposure', exposureMilliEv: 350 }], true);
    await act(() => result.current.startSetDraft(reuseIntent));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.scope).toBe('project');
    expect(result.current.view.intent?.engineStepWords).toBeNull();
    expect(result.current.view.intent?.directAdjustmentWords).toBeNull();
    expect(result.current.view.intent?.reusedOperations).toEqual([{ kind: 'exposure', exposureMilliEv: 350 }]);
    expect(result.current.view.intent?.summaryLabel).toContain(openDoc.name);
    expect(result.current.view.tiles).toHaveLength(3);
    expect(result.current.view.tiles.every(tile => tile.status === 'ready' && tile.checked)).toBe(true);
    conv.draftLook = null;
    await act(() => result.current.startSetDraft(reuseIntent));
    expect(result.current.view.tiles).toHaveLength(3);
  } finally {
    bindActiveAskDocumentConversations(null);
  }
});

it('keeps the original and refuses direct and batch publication of a people-only mask', async () => {
  distinctPreviewUrls();
  segmentation.face = { grid: new Float32Array(256 * 256), portraitEvidence: true,
    preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: 20, sourceHeight: 20,
      padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };
  segmentation.cutout = () => ({ alpha: new Uint8Array(400).fill(255, 140, 260), method: 'portrait' });
  const analysis = await askPreparationWorkerClient.analyzeSetTile({
    tileId: 'sample', width: 20, height: 20, rgba: texturedPhoto(120),
  });
  if (!analysis) throw new Error('Expected analysis');
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({
    ...analysis, plainBackdrop: false, matteConfidence: 'high',
  });
  const render = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview');
  const visit = vi.fn(async () => project.documents[0]);
  const { result } = renderHook(() => useAskSetController({
    actions: { applyAskSetFullSize: vi.fn(), withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions,
  }));

  await act(() => result.current.startSetDraft(compile('make all the photos consistent on a pure white background')));
  const tile = result.current.view.tiles[0]!;
  expect(tile).toMatchObject({ subjectReview: 'scene-photo', afterUrl: null, checked: false, pointRepairable: false });
  expect(tile.beforeUrl).toBeTruthy();
  expect(render).not.toHaveBeenCalled();

  await act(() => result.current.keepTile(tile.id));
  act(() => result.current.toggleChecked(tile.id, true));
  await act(() => result.current.handleFollowUp('include #1'));
  expect(result.current.view.tiles[0]?.checked).toBe(false);
  await act(() => result.current.keepAll());
  expect(visit).not.toHaveBeenCalled();
  act(() => result.current.toggleSkipTile(tile.id));
  expect(result.current.view.tiles[0]).toMatchObject({ skipped: true, afterUrl: null, checked: false });
});

it('uses the source alpha on cutouts and distinguishes a missing studio product from an edge check', async () => {
  const masked = texturedPhoto(120);
  for (let i = 0; i < 400; i += 1) {
    const x = i % 20, y = Math.floor(i / 20);
    masked[i * 4 + 3] = x < 4 || x >= 16 || y < 4 || y >= 16 ? 0 : x === 4 ? 96 : 255;
  }
  const studio = new Uint8Array(1600).fill(240);
  for (let i = 3; i < studio.length; i += 4) studio[i] = 255;
  const model = vi.fn(() => null);
  segmentation.cutout = model;
  storage.composite = id => id === 'tile-1' ? masked : studio;
  const analyze = vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile');
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make all the photos consistent on a pure white background')));

  expect(model).toHaveBeenCalledTimes(2);
  expect(analyze.mock.calls[0]?.[0]).toMatchObject({
    sourceAlphaCutout: true, cutoutAlpha: Uint8Array.from({ length: 400 }, (_, i) => masked[i * 4 + 3]!),
  });
  expect(result.current.view.tiles[0]).toMatchObject({ matteConfidence: 'high', subjectReview: null, checked: true });
  expect(result.current.view.tiles[1]).toMatchObject({
    subjectReview: 'choose-product', checked: false, afterUrl: null, pointRepairable: true,
  });
});

it('reports the actual no-change outcome when a set has no comparable products', async () => {
  storage.composite = () => texturedPhoto(120);
  const reply = vi.fn();
  const apply = vi.fn();
  const { result } = renderHook(() => useAskSetController({
    actions: { applyAskSetFullSize: apply } as unknown as CanvasActions, onReply: reply,
  }));
  await act(() => result.current.startSetDraft(compile('make all the photos consistent')));

  expect(result.current.view.tiles).toHaveLength(3);
  expect(result.current.view.tiles.every(tile => tile.noChange && !tile.afterUrl && !tile.checked)).toBe(true);
  const counts = countAskSetOutcomes(result.current.view.tiles);
  expect(counts).toMatchObject({ drafts: 0, eligible: 0, unchanged: 3 });
  expect(result.current.view.toneReviewLine).toBe(COPY.toneKeptNoPeersCount(3));
  expect(reply).toHaveBeenLastCalledWith(COPY.replyPreparedSet(counts, COPY.toneKeptNoPeersCount(3)), false, expect.any(String));

  await act(() => result.current.keepTile('photo-1'));
  await act(() => result.current.keepAll());
  expect(apply).not.toHaveBeenCalled();

  await act(() => result.current.handleFollowUp('make #1 brighter'));
  expect(countAskSetOutcomes(result.current.view.tiles)).toMatchObject({ drafts: 1, eligible: 1, unchanged: 2 });
  await act(() => result.current.handleFollowUp('undo #1'));
  expect(countAskSetOutcomes(result.current.view.tiles)).toMatchObject({ drafts: 0, eligible: 0, unchanged: 3 });
  expect(apply).not.toHaveBeenCalled();
});

it('inspectTile100 on an engineDraft tile encodes candidate pixels for After while preserving live Before dimensions', async () => {
  const liveWidth = 8;
  const liveHeight = 6;
  const captureWidth = 4;
  const captureHeight = 3;
  const sourceRgba = new Uint8Array(captureWidth * captureHeight * 4);
  for (let i = 0; i < sourceRgba.length; i += 4) sourceRgba.set([10, 20, 30, 255], i);
  const candidateRgba = new Uint8Array(captureWidth * captureHeight * 4);
  for (let i = 0; i < candidateRgba.length; i += 4) candidateRgba.set([200, 40, 10, 255], i);
  const sourcePixels = encodeGeneralImagePixels(captureWidth, captureHeight, sourceRgba)!;
  const expectedAfterPng = encodeRgba8Png({ width: captureWidth, height: captureHeight, data: candidateRgba });
  const expectedKeptBeforePng = encodeRgba8Png({ width: captureWidth, height: captureHeight, data: sourceRgba });
  const liveBeforePng = new Uint8Array([9, 8, 7, 6]);
  const blobs = new Map<string, Blob>();
  let nextUrlId = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL(blob: Blob) {
      const url = `blob:inspect-${++nextUrlId}`;
      blobs.set(url, blob);
      return url;
    }
    static revokeObjectURL() {}
  });

  const doc1 = createBlankDocument(liveWidth, liveHeight, 'Tab 1');
  const doc2 = createBlankDocument(liveWidth, liveHeight, 'Tab 2');
  useEditorStore.getState().setDocument(doc1);
  const sess1 = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(doc2);
  const sess2 = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(doc1);
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [
      { ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Tab 1', session: sess1 },
      { ...createEmptyDocumentTab('tab-2'), kind: 'document', title: 'Tab 2', session: sess2 },
    ],
  });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });

  const status = {
    version: GENERAL_IMAGE_PROTOCOL,
    workerId: 'worker',
    runtime: 'ready' as const,
    provider: 'openai',
    model: 'model',
    providerReady: true,
    modelRouting: GENERAL_IMAGE_TEST_POLICY,
    modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null,
  };
  engineClient.worker = {
    status: vi.fn(async () => status),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Replace backdrop.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, source: { fill: [200, 40, 10] }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Edited by engine.',
      });
    }),
    experiment: vi.fn(async () => ({
      kind: 'candidate' as const,
      pixels: encodeGeneralImagePixels(captureWidth, captureHeight, candidateRgba)!,
      report: { summary: 'Changed.', measurements: {} },
    })),
    imageEdit: vi.fn(async () => ({
      pixels: encodeGeneralImagePixels(captureWidth, captureHeight, candidateRgba)!,
      summary: 'Changed.',
      measurements: {},
      chargedMicros: 0,
      costStatus: 'actual' as const,
    })),
    cancel: vi.fn(async () => undefined),
  };
  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);

  const inspectPair = vi.fn(async () => ({
    width: liveWidth,
    height: liveHeight,
    beforeWidth: liveWidth,
    beforeHeight: liveHeight,
    beforePng: liveBeforePng,
    afterPng: liveBeforePng,
  }));
  const publish = vi.fn(async ({ binding }: { binding: { documentId: string; revision: number; generation: number } }) => {
    const before = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Keep', before, { ...before, name: 'Kept' });
    return { status: 'published' as const, historyEntryId: 'keep', layerId: 'layer', form: 'replacement' as const, binding, sourceKey: null };
  });
  const actions = {
    applyAskSetFullSize: vi.fn(),
    inspectAskSetFullSize: inspectPair,
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      const doc = id === 'tab-1' ? doc1 : doc2;
      useEditorStore.getState().setDocument(doc);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
          sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, ...sourcePixels },
        };
      }),
      publish,
    },
  } as unknown as CanvasActions;

  try {
    const intent = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
    const { result } = renderHook(() => useAskSetController({ actions }));
    await act(() => result.current.startSetDraft(intent));
    await act(() => result.current.startEngine(askSetEngineConsentKey(setup, status)));

    await waitFor(() => {
      expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy();
      expect(result.current.view.tiles[0]?.engineDraft).toBe(true);
    });
    const tile = result.current.view.tiles[0]!;
    await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
    expect(result.current.view.tiles[0]?.status).toBe('ready');

    await act(() => result.current.inspectTile100(tile.id));
    expect(inspectPair).toHaveBeenCalledWith(doc1, expect.objectContaining({
      operations: [],
      backgroundFill: null,
      toneAdjustment: null,
      cutout: null,
    }));
    const inspection = result.current.view.inspection!;
    expect(inspection.error).toBeNull();
    expect(inspection.loading).toBe(false);
    expect(inspection.width).toBe(captureWidth);
    expect(inspection.height).toBe(captureHeight);
    expect(inspection.beforeWidth).toBe(liveWidth);
    expect(inspection.beforeHeight).toBe(liveHeight);
    expect(inspection.beforeUrl).toBeTruthy();
    expect(inspection.afterUrl).toBeTruthy();
    expect(inspection.afterUrl).not.toBe(inspection.beforeUrl);
    // The view is tied to the draft the tile shows, so Keep from it stores what is on screen.
    expect(inspection.draftUrl).toBe(tile.afterUrl);

    const readBlobBytes = (url: string) => new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blobs.get(url)!);
    });
    expect(await readBlobBytes(inspection.beforeUrl!)).toEqual(liveBeforePng);
    expect(await readBlobBytes(inspection.afterUrl!)).toEqual(expectedAfterPng);

    // Keeping the engine draft keeps the same publication/History behaviour, and re-inspecting after Keep still
    // compares the pre-Keep captured source against the candidate result.
    await act(() => result.current.keepTile(tile.id));
    expect(publish).toHaveBeenCalledOnce();
    expect(result.current.view.tiles[0]?.status).toBe('kept');

    await act(() => result.current.inspectTile100(tile.id));
    const keptInspection = result.current.view.inspection!;
    expect(keptInspection.error).toBeNull();
    expect(keptInspection.width).toBe(captureWidth);
    expect(keptInspection.height).toBe(captureHeight);
    expect(keptInspection.beforeWidth).toBe(captureWidth);
    expect(keptInspection.beforeHeight).toBe(captureHeight);
    expect(await readBlobBytes(keptInspection.beforeUrl!)).toEqual(expectedKeptBeforePng);
    expect(await readBlobBytes(keptInspection.afterUrl!)).toEqual(expectedAfterPng);

    // The undone result, and the same one kept again, are still what this view compares.
    await act(() => result.current.undoTile(tile.id));
    await act(() => result.current.inspectTile100(tile.id));
    expect(await readBlobBytes(result.current.view.inspection!.beforeUrl!)).toEqual(liveBeforePng);
    expect(await readBlobBytes(result.current.view.inspection!.afterUrl!)).toEqual(expectedAfterPng);
    await act(() => result.current.keepTile(tile.id));
    expect(publish).toHaveBeenCalledTimes(2);
    await act(() => result.current.inspectTile100(tile.id));
    expect(await readBlobBytes(result.current.view.inspection!.beforeUrl!)).toEqual(expectedKeptBeforePng);
    expect(await readBlobBytes(result.current.view.inspection!.afterUrl!)).toEqual(expectedAfterPng);
  } finally {
    generalImageSessionSetup.clear();
  }
});

it('names a refused photo and its reason in Keep All’s reply, clears stale keepNote on whole-set follow-up, and reports single-tile Keep refusals', async () => {
  storage.available = Infinity;
  let calls = 0;
  const actions = {
    applyAskSetFullSize: vi.fn(async () => {
      calls += 1;
      if (calls >= 3) throw new Error(COPY.noteCropRefused);
      return createBlankDocument(20, 20, `Kept ${calls}`);
    }),
    withTransientLibrarySnapshotDocument: vi.fn(async (_id: string, run: () => Promise<unknown>) => run()),
  } as unknown as CanvasActions;
  const reply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions, onReply: reply }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  await act(() => result.current.keepAll());
  expect(result.current.view.tiles[2]).toMatchObject({ status: 'ready', note: COPY.noteCropRefused, keepNote: COPY.noteCropRefused });
  expect(reply).toHaveBeenLastCalledWith(
    `Kept 2 of 3 photos. Photo 3 was not kept: ${COPY.noteCropRefused}`,
    false,
    expect.any(String),
    project.documents.slice(0, 2).map(ref => ({ projectId: project.id, photoId: ref.id })),
  );
  // Single-photo Keep refusal also replies with the reason, without a redundant "Kept 0 of 1 photo." prefix.
  await act(() => result.current.keepTile(result.current.view.tiles[2]!.id));
  expect(reply).toHaveBeenLastCalledWith(
    `Photo 3 was not kept: ${COPY.noteCropRefused}`,
    false,
    expect.any(String),
  );
  // A whole-set follow-up redrafts the unkept tile and clears its old Keep refusal.
  await act(() => result.current.handleFollowUp('make them brighter', reply));
  expect(result.current.view.tiles[2]?.keepNote).toBeUndefined();
  expect(result.current.view.tiles[2]?.note).not.toBe(COPY.noteCropRefused);

  // When all are kept, the reply stays unchanged; duplicate names get #N and >3 distinct reasons cap cleanly.
  expect(COPY.replyKeptSet(3, 3)).toBe('Kept 3 of 3 photos.');
  expect(COPY.replyKeptSet(1, 3, [
    { name: 'IMG_0001', ordinal: 1, note: COPY.noteAlreadyShape },
    { name: 'IMG_0001', ordinal: 3, note: COPY.noteAlreadyShape },
  ])).toBe(`Kept 1 of 3 photos. IMG_0001 (#1) and IMG_0001 (#3) were not kept: ${COPY.noteAlreadyShape}`);
  expect(COPY.replyKeptSet(0, 5, [
    { name: 'A', note: 'Reason 1.' },
    { name: 'B', note: 'Reason 2.' },
    { name: 'C', note: 'Reason 3.' },
    { name: 'D', note: 'Reason 4.' },
    { name: 'E', note: 'Reason 5.' },
  ])).toBe('Kept 0 of 5 photos. A was not kept: Reason 1. B was not kept: Reason 2. C was not kept: Reason 3. 2 more photos were not kept.');
});

it('refuses an out-of-range reference photo match with the project count instead of clamping to the last photo', async () => {
  const reply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  const openTiles = result.current.view.tiles;
  await act(() => result.current.startSetDraft(compile('match them to photo 9'), undefined, reply));
  expect(reply).toHaveBeenLastCalledWith(SET_MATCH_COPY.noPattern(3), false);
  expect(result.current.view.tiles).toBe(openTiles);
  await act(() => result.current.startSetDraft(compile('match them to photo 0'), undefined, reply));
  expect(reply).toHaveBeenLastCalledWith(SET_MATCH_COPY.noPattern(3), false);
  expect(result.current.view.tiles).toBe(openTiles);
});

it('releases standalone whole-set wishes after a failed or stopped set with no ready drafts', async () => {
  const renderSpy = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockRejectedValue(new Error('boom'));
  try {
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));
    await act(() => result.current.startSetDraft(compile('make all photos warmer')));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.tiles.every(tile => tile.status === 'error')).toBe(true);
    expect(result.current.draftCounts().drafts).toBe(0);
    // Standalone whole-set wish must start a fresh set rather than steering dead error tiles.
    expect(result.current.takesWords('make it brighter')).toBe(false);
    await expect(act(() => result.current.handleFollowUp('make it brighter', reply))).resolves.toBe(false);
  } finally {
    renderSpy.mockRestore();
  }

  // Cancelled/stopped mid-preparation with 0 ready drafts also releases standalone wishes.
  let releasePending!: () => void;
  const gate = new Promise<void>(resolve => { releasePending = resolve; });
  const slowSpy = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async () => {
    await gate;
    throw new DOMException('Aborted', 'AbortError');
  });
  try {
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));
    act(() => { void result.current.startSetDraft(compile('make all photos warmer')); });
    await waitFor(() => expect(result.current.view.preparing).toBe(true));
    act(() => { result.current.stop(); });
    releasePending();
    await waitFor(() => expect(result.current.view.preparing).toBe(false));
    expect(result.current.draftCounts().drafts).toBe(0);
    expect(result.current.takesWords('make it brighter')).toBe(false);
    await expect(act(() => result.current.handleFollowUp('make it brighter', reply))).resolves.toBe(false);
  } finally {
    slowSpy.mockRestore();
  }
});
