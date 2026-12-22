// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import * as pixels from '@/lib/automation/generalImage/pixels';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import type { LibraryProject } from '@/lib/library/types';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askSetProgress } from './askSetProgress';
import { useAskSetController } from './useAskSetController';

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

afterEach(() => { cleanup(); generalImageSessionSetup.clear(); vi.restoreAllMocks(); });

it.each(['unchanged', 'changed', 'stopped', 'stopped-thumbnail', 'clarified', 'whole-photo', 'superseded', 'closed-project'] as const)('checks the set engine lifecycle (%s)', async scenario => {
  const first = createBlankDocument(1, 1, 'First');
  const second = createBlankDocument(1, 1, 'Second');
  useEditorStore.getState().setDocument(first);
  const firstSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(second);
  const secondSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(first);
  useDocumentTabsStore.setState({ activeTabId: 'tab-1', tabs: [
    { ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'First', session: firstSession },
    { ...createEmptyDocumentTab('tab-2'), kind: 'document', title: 'Second', session: secondSession },
  ] });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  const closed = scenario === 'closed-project';
  const project: LibraryProject = { id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1,
    documents: [first, second].map(doc => ({ id: doc.id, title: doc.name, width: 1, height: 1, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: doc.id } })) };
  const save = vi.fn(async (_projectId: string, ref: LibraryProject['documents'][number]) => ref);
  if (closed) {
    useEditorStore.getState().setDocument(null);
    useDocumentTabsStore.setState({ activeTabId: null, tabs: [] });
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    vi.spyOn(await import('@/ui/projects/saveProjectEdit'), 'saveProjectEdit').mockImplementation(save);
    const documents = await import('@/lib/library/projectDocumentAccess');
    vi.spyOn(documents, 'loadProjectDocuments').mockResolvedValue({
      ...await documents.loadProjectDocuments(), projectSnapshotStorageHeadroom: async () => Infinity,
    });
  }
  const wholePhoto = scenario === 'whole-photo';
  const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
    provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
    modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: wholePhoto ? { provider: 'openai', model: 'fixture-image', executionRevision: 'fixture-v1', maxCostMicrosPerCall: 100_000 } : null };
  let finishCapture!: () => void;
  let finishCritique!: () => void;
  let secondCaptureStarted = false;
  const captureGate = new Promise<void>(resolve => { finishCapture = resolve; });
  const critiqueGate = new Promise<void>(resolve => { finishCritique = resolve; });
  if (scenario === 'superseded') {
    const reviewMod = await import('@/lib/automation/generalImage/reviewContract');
    let reviewCalls = 0;
    vi.spyOn(reviewMod, 'reviewDraft').mockImplementation(async () => {
      reviewCalls += 1;
      if (reviewCalls === 1) {
        await critiqueGate;
        return {
          state: 'look',
          doubts: [{
            layerId: 'l-1',
            primitive: 'intent',
            about: 'intent',
            box: null,
            from: 'review',
            gating: true,
            note: 'Needs more warmth.',
          }],
        };
      }
      return { state: 'clean', doubts: [] };
    });
  }
  const experiments = new Map<string, number>();
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => {
      const count = experiments.get(request.taskId) ?? 0;
      if (request.layerProgram?.mode === 'review') {
        if (scenario === 'superseded' && count === 1) {
          await critiqueGate;
          return generalImageTestTurn(request, {
            kind: 'layer-program-review',
            findings: [{
              layerId: 'l-1',
              primitive: 'intent',
              about: 'intent',
              result: 'fail',
              box: null,
              preExisting: false,
              matchesControl: false,
              note: 'Needs more warmth.',
            }],
            summary: 'Adjust further.',
          });
        }
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      }
      if (request.layerProgram?.mode === 'repair') {
        experiments.set(request.taskId, count + 1);
        return generalImageTestTurn(request, {
          kind: 'layer-program-repair',
          targetLayerId: 'l-1',
          queries: [],
          replacementLayers: [{
            id: 'l-1',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { fill: [40, 180, 220] },
            detail: 'none',
          }],
          reframe: null,
          summary: 'Brighter.',
        });
      }
      if (wholePhoto) {
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Replace the background.', layerId: 'l-1' }],
          queries: [],
          pre: [{
            id: 'l-1',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { generative: { prompt: 'Replace the background.', refs: [] } },
            detail: 'none',
          }],
          reframe: null,
          post: [],
          summary: 'Replace the background.',
        });
      }
      if (scenario === 'clarified' && !request.userDirections.length) {
        return generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] });
      }
      experiments.set(request.taskId, count + 1);
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
        queries: [],
        pre: scenario === 'superseded'
          ? [{
              id: 'l-1',
              kind: 'patch',
              where: { part: 'whole-photo' },
              source: { fill: [180, 60, 40] },
              detail: 'none',
            }]
          : [{
              id: 'l-1',
              kind: 'adjust',
              where: { part: 'whole-photo' },
              node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 },
            }],
        reframe: null,
        post: [],
        summary: 'Adjust.',
      });
    }),
    experiment: vi.fn(async request => {
      const count = (experiments.get(request.taskId) ?? 0) + 1;
      experiments.set(request.taskId, count);
      return { kind: 'candidate' as const, pixels: { width: 1, height: 1,
        rgbaBase64: scenario === 'superseded' && count > 1 ? 'PgAA/w==' : 'MgAA/w==' }, report: { summary: 'Changed.', measurements: {} } };
    }),
    authorizeWholePhoto: vi.fn(async request => ({ ...request, grantedBy: 'user-click' as const, expiresAt: Date.now() + 60_000 })),
    imageEdit: vi.fn(async () => ({ pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' }, summary: 'Changed.',
      measurements: {}, chargedMicros: 100_000, costStatus: 'actual' as const })),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000,
    pace: scenario === 'clarified' ? 'until-accepted' as const : 'until-complete' as const, allowImageServices: wholePhoto,
    maxImageCostMicros: wholePhoto ? 200_000 : 0, imageServiceName: wholePhoto ? 'openai / fixture-image' : null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  const publish = vi.fn(async ({ binding }: { binding: { documentId: string; revision: number; generation: number } }) => {
    const before = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Keep', before, { ...before, name: 'Kept' });
    return { status: 'published' as const, historyEntryId: 'keep', layerId: 'layer', form: 'replacement' as const, binding, sourceKey: null };
  });
  const actions = {
    applyAskSetFullSize: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn(async (source: { tileDocumentId: string },
      visit: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
      const doc = source.tileDocumentId === first.id ? first : second;
      const editor = useEditorStore.getState();
      const previous = editor.captureDocumentSession();
      editor.setDocument(doc);
      try {
        return await visit({ documentId: doc.id, assertActive: () => {} });
      } finally {
        if (previous) editor.restoreDocumentSession(previous);
        else editor.setDocument(null);
      }
    }),
    generalImage: { capture: vi.fn(async () => {
      const doc = useEditorStore.getState().document!;
      if (scenario === 'superseded' && doc === second) {
        secondCaptureStarted = true;
        await captureGate;
      }
      return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
        asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
    }), publish },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      const doc = id === 'tab-1' ? first : second;
      useEditorStore.getState().setDocument(doc);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;
  // Only words that ask for new image content admit the image service on the first plan; the whole-photo case uses them.
  const intent = readAskSetRequest(closed ? 'replace the background in all project photos with a beach'
    : wholePhoto ? 'generate a beach background in all open photos'
      : 'replace the background in all open photos with a beach', { hasOpenDocument: !closed, availableSetCount: 2 });
  if (!intent) throw new Error('No set request');
  const requestReply = vi.fn();
  const actionReply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions, onReply: actionReply }));
  await act(() => result.current.startSetDraft(intent, undefined, requestReply));
  if (scenario === 'stopped') {
    await act(async () => {
      const pending = result.current.startEngine(askSetEngineConsentKey(setup, status));
      result.current.stop();
      await pending;
    });
    expect(actions.generalImage!.capture).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    return;
  }
  if (scenario === 'stopped-thumbnail') {
    const encode = pixels.createGeneralImagePreview;
    let finishThumbnails!: () => void;
    const thumbnailGate = new Promise<void>(resolve => { finishThumbnails = resolve; });
    let pendingThumbnails = 0;
    vi.spyOn(pixels, 'createGeneralImagePreview').mockImplementation(async (image, id, role) => {
      if (role === 'candidate' && id === 'candidate-1') {
        pendingThumbnails += 1;
        await thumbnailGate;
      }
      return encode(image, id, role);
    });
    let running!: Promise<void>;
    await act(async () => { running = result.current.startEngine(askSetEngineConsentKey(setup, status)); });
    try {
      await waitFor(() => {
        expect(result.current.view.tiles[0]?.engineDraft).toBe(true);
        expect(pendingThumbnails).toBeGreaterThan(0);
      });
      expect(result.current.view.tiles[0]?.afterUrl).toBeNull();
      act(() => result.current.stop());
      await act(async () => { finishThumbnails(); await running; });
      expect(result.current.view.tiles[0]?.afterUrl).toBeNull();
      expect(publish).not.toHaveBeenCalled();
    } finally {
      await act(async () => { finishThumbnails(); await running; });
    }
    return;
  }
  if (scenario === 'superseded') {
    let running!: Promise<void>;
    let queuedKeep: Promise<void> | undefined;
    await act(async () => { running = result.current.startEngine(askSetEngineConsentKey(setup, status)); });
    try {
      await waitFor(() => {
        expect(secondCaptureStarted).toBe(true);
        expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy();
      });
      const original = result.current.view.tiles[0]!;
      await act(() => result.current.markEnginePreviewPresented(original.id, original.afterUrl!, original.enginePreviewCandidateId!));
      expect(result.current.view.tiles[0]?.status).toBe('ready');
      await act(async () => { queuedKeep = result.current.keepTile(original.id); });
      expect(publish).not.toHaveBeenCalled();
      await act(async () => { finishCritique(); });
      await waitFor(() => {
        expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy();
        expect(result.current.view.tiles[0]?.afterUrl).not.toBe(original.afterUrl);
      });
      const replacement = result.current.view.tiles[0]!;
      expect(replacement.enginePreviewCandidateId).not.toBe(original.enginePreviewCandidateId);
      await act(() => result.current.markEnginePreviewPresented(replacement.id, replacement.afterUrl!, replacement.enginePreviewCandidateId!));
      expect(result.current.view.tiles[0]?.status).toBe('ready');
      await act(async () => { finishCapture(); await queuedKeep; });
      expect(publish).not.toHaveBeenCalled();
      await act(() => result.current.keepTile(replacement.id));
      expect(publish).toHaveBeenCalledOnce();
    } finally {
      await act(async () => { finishCritique(); finishCapture(); await Promise.all([running, queuedKeep]); });
    }
    return;
  }
  await act(() => result.current.startEngine(askSetEngineConsentKey(setup, status)));
  expect(publish).not.toHaveBeenCalled();
  if (closed) {
    expect(requestReply.mock.calls.map(([reply]) => reply)).toEqual([COPY.replyNeedsEngine(result.current.view.tiles.length)]);
    for (const tile of result.current.view.tiles) {
      await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
    }
    // Image-engine results never join Keep All: each is kept from its own view.
    await act(() => result.current.keepAll());
    expect(publish).not.toHaveBeenCalled();
    for (const tile of result.current.view.tiles) await act(() => result.current.keepTile(tile.id));
    expect(publish).toHaveBeenCalledTimes(2);
    expect(save.mock.calls.map(([, ref]) => ref.id)).toEqual([first.id, second.id]);
    expect(requestReply).toHaveBeenLastCalledWith('', false);
    expect(requestReply.mock.calls.flat()).not.toContain(COPY.noDraft);
    expect(actionReply).toHaveBeenLastCalledWith(COPY.replyKeptSet(1, 1), false, expect.any(String),
      [{ projectId: project.id, photoId: project.documents[1]!.id }]);
    expect(askSetProgress(result.current.view)).toBe(COPY.replyKeptSet(2, 2));
    return;
  }
  if (wholePhoto) {
    const [tile, other] = result.current.view.tiles;
    const question = tile!.engineWholePhotoQuestion!;
    expect(question).toMatchObject({ taskId: expect.any(String), intentRevision: expect.any(Number) });
    expect(other!.engineWholePhotoQuestion).toMatchObject({ taskId: expect.any(String), intentRevision: expect.any(Number) });
    expect(other!.engineWholePhotoQuestion?.taskId).not.toBe(question.taskId);
    expect(worker.authorizeWholePhoto).not.toHaveBeenCalled();
    expect(worker.imageEdit).not.toHaveBeenCalled();
    await act(() => result.current.authorizeEngineWholePhoto(other!.id, question));
    await act(() => result.current.authorizeEngineWholePhoto(tile!.id, { ...question, intentRevision: question.intentRevision + 1 }));
    expect(worker.authorizeWholePhoto).not.toHaveBeenCalled();
    await act(() => result.current.authorizeEngineWholePhoto(tile!.id, question));
    expect(worker.authorizeWholePhoto).toHaveBeenCalledExactlyOnceWith({
      version: GENERAL_IMAGE_PROTOCOL, taskId: question.taskId, turnId: question.intentRevision,
    }, expect.any(AbortSignal));
    expect(worker.imageEdit).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    return;
  }
  if (scenario === 'clarified') {
    const pending = result.current.view.tiles[0]!;
    expect(pending.engineQuestion?.text).toBe('Which color?');
    expect(pending.engineQuestion?.options).toEqual(['Blue', 'Green']);
    const before = vi.mocked(worker.propose).mock.calls.length;
    await act(() => result.current.answerEngineQuestion(pending.id, { ...pending.engineQuestion!, intentRevision: -1 }, 'Blue'));
    expect(worker.propose).toHaveBeenCalledTimes(before);
    await act(() => result.current.answerEngineQuestion(pending.id, pending.engineQuestion!, 'Blue'));
    expect(vi.mocked(worker.propose).mock.calls.some(([request]) => request.userDirections.some(words => words.includes('Blue')))).toBe(true);
  }
  await waitFor(() => expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy());
  const tile = result.current.view.tiles[0]!;
  await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, 'stale-candidate'));
  await act(() => result.current.keepTile(tile.id));
  expect(publish).not.toHaveBeenCalled();
  await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
  expect(result.current.view.tiles[0]?.status).toBe('ready');
  if (scenario === 'changed') act(() => useEditorStore.setState({ document: { ...first, revision: first.revision + 1 } }));
  await act(() => result.current.keepTile(tile.id));
  if (scenario === 'changed') {
    expect(publish).not.toHaveBeenCalled();
    expect(result.current.view.tiles[0]?.status).not.toBe('kept');
    return;
  }
  expect(publish).toHaveBeenCalledOnce();
  expect(result.current.view.tiles[0]?.status).toBe('kept');
  await act(() => result.current.undoTile(tile.id));
  expect(useEditorStore.getState().document).toBe(first);
  // Undo ends the engine's task but not the result it returned: the photo is a draft again, never ticked for Keep All.
  expect(result.current.view.tiles[0]).toMatchObject({ status: 'ready', checked: false, canUndo: false, note: COPY.noteUndone, afterUrl: tile.afterUrl });
  const calls = () => [worker.propose, worker.experiment, worker.imageEdit, worker.authorizeWholePhoto].map(call => call ? vi.mocked(call).mock.calls.length : 0);
  const sent = calls();
  const publishedPixels = () => publish.mock.calls.map(([request]) => (request as unknown as { pixels: { rgbaBase64: string } }).pixels.rgbaBase64);

  // The editor's Redo still brings the Keep back, and the draft cannot be applied on top of it.
  act(() => useEditorStore.getState().redo());
  expect(useEditorStore.getState().document?.name).toBe('Kept');
  await act(() => result.current.keepTile(tile.id));
  expect(publish).toHaveBeenCalledOnce();
  act(() => useEditorStore.getState().undo());
  expect(useEditorStore.getState().document).toBe(first);

  // Keep All passes over the undone result.
  await act(() => result.current.keepAll());
  expect(publish).toHaveBeenCalledOnce();

  for (const round of [2, 3]) {
    const steps = useEditorStore.getState().history.undoStack.length;
    await act(() => Promise.all([result.current.keepTile(tile.id), result.current.keepTile(tile.id)]));
    expect(publish).toHaveBeenCalledTimes(round);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(steps + 1);
    expect(result.current.view.tiles[0]).toMatchObject({ status: 'kept', canUndo: true });
    await act(() => result.current.undoTile(tile.id));
    expect(useEditorStore.getState().document).toBe(first);
    expect(result.current.view.tiles[0]).toMatchObject({ status: 'ready', note: COPY.noteUndone });
  }
  expect(new Set(publishedPixels()).size).toBe(1);
  expect(calls()).toEqual(sent);

  // The photo the result was made from is gone: nothing is written over the later edit.
  act(() => useEditorStore.getState().commitDocumentChange('Later edit', first, { ...first, name: 'Later' }));
  await act(() => result.current.keepTile(tile.id));
  expect(publish).toHaveBeenCalledTimes(3);
  expect(useEditorStore.getState().document?.name).toBe('Later');
  expect(result.current.view.tiles[0]?.status).toBe('ready');

  // Undoing that edit brings the photo back, and the result with it.
  act(() => useEditorStore.getState().undo());
  await act(() => result.current.keepTile(tile.id));
  expect(publish).toHaveBeenCalledTimes(4);
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});

it('refuses to mark an engine draft keepable on a mismatched preview URL and stores the exact presented candidate bytes on Keep', async () => {
  const photo = createBlankDocument(1, 1, 'Solo');
  useEditorStore.getState().setDocument(photo);
  const session = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [{ ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Solo', session }],
  });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });

  const status = {
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
    provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
    modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null,
  };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' })
      : generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
          queries: [],
          pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
          reframe: null, post: [], summary: 'Adjust.',
        })),
    experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' }, report: { summary: 'Changed.', measurements: {} } })),
    imageEdit: vi.fn(async () => ({ pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' }, summary: 'Changed.', measurements: {}, chargedMicros: 0, costStatus: 'actual' as const })),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = {
    pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const, allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  const presentedBytes: string[] = [];
  const encodePreview = pixels.createGeneralImagePreview;
  vi.spyOn(pixels, 'createGeneralImagePreview').mockImplementation(async (image, id, role) => {
    if (role === 'candidate') presentedBytes.push(image.rgbaBase64);
    return encodePreview(image, id, role);
  });
  const publish = vi.fn(async ({ binding }: { binding: { documentId: string; revision: number; generation: number }; pixels?: { rgbaBase64?: string } }) => {
    const before = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Keep', before, { ...before, name: 'Kept' });
    return { status: 'published' as const, historyEntryId: 'keep', layerId: 'layer', form: 'replacement' as const, binding, sourceKey: null };
  });
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish,
    },
    switchDocumentTab: vi.fn(async () => undefined),
  } as unknown as CanvasActions;

  const intent = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 1 })!;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
  await act(() => result.current.startEngine(askSetEngineConsentKey(setup, status)));
  await waitFor(() => expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy());

  const tile = result.current.view.tiles[0]!;
  expect(presentedBytes).toHaveLength(1);
  // 1. Mismatched preview URL with matching candidateId must not mark the draft ready or allow Keep.
  await act(() => result.current.markEnginePreviewPresented(tile.id, 'blob:different-preview', tile.enginePreviewCandidateId!));
  expect(result.current.view.tiles[0]?.status).toBe('needs-engine');
  await act(() => result.current.keepTile(tile.id));
  expect(publish).not.toHaveBeenCalled();

  // 2. Exact URL + candidateId marks the draft ready, and Keep publishes the exact bytes that were presented.
  await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
  expect(result.current.view.tiles[0]?.status).toBe('ready');
  await act(() => result.current.keepTile(tile.id));
  expect(publish).toHaveBeenCalledOnce();
  expect(publish.mock.calls[0]?.[0]?.pixels?.rgbaBase64).toBe(presentedBytes[0]);
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});

it('forwards engine question options and detail onto tile.engineQuestion without blank options', async () => {
  const photo = createBlankDocument(1, 1, 'Mug');
  useEditorStore.getState().setDocument(photo);
  const session = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [{ ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Mug', session }],
  });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });

  const status = {
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
    provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
    modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null,
  };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = {
    pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000,
    pace: 'until-accepted' as const, allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);

  const listeners = new Set<() => void>();
  const answer = vi.fn(async () => undefined);
  const snapshot = {
    taskId: 'task-detail',
    phase: 'needs-input' as const,
    intentRevision: 3,
    candidates: [],
    selectedCandidateId: null,
    question: {
      text: 'Which background?',
      options: ['Warm linen', '  ', 'Cool slate'],
      detail: '  Keeps the product shadow intact.  ',
    },
    error: null,
    summary: 'Waiting for your choice.',
  };
  const controllerMod = await import('@/automationRuntime/generalImage/generalImageTaskController');
  vi.spyOn(controllerMod, 'createGeneralImageTaskController').mockReturnValue({
    getSnapshot: () => snapshot as unknown as ReturnType<ReturnType<typeof controllerMod.createGeneralImageTaskController>['getSnapshot']>,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setPace: vi.fn(),
    start: vi.fn(async () => { for (const listener of listeners) listener(); }),
    answer,
    stop: vi.fn(),
    dispose: vi.fn(),
  } as unknown as ReturnType<typeof controllerMod.createGeneralImageTaskController>);

  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => ({
        binding: { documentId: photo.id, revision: photo.revision, generation: 1 }, sourceKey: null,
        asset: { id: 'source', name: photo.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
      })),
      publish: vi.fn(),
    },
    switchDocumentTab: vi.fn(async () => undefined),
  } as unknown as CanvasActions;

  const intent = readAskSetRequest('replace the background in all open photos with a studio surface', { hasOpenDocument: true, availableSetCount: 1 })!;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
  await act(() => result.current.startEngine(askSetEngineConsentKey(setup, status)));

  const question = result.current.view.tiles[0]?.engineQuestion;
  expect(question).toEqual({
    text: 'Which background?',
    intentRevision: 3,
    options: ['Warm linen', 'Cool slate'],
    detail: 'Keeps the product shadow intact.',
  });

  // A chip clicked while that answer is still waiting or in flight sends nothing more.
  const tileId = result.current.view.tiles[0]!.id;
  await act(() => Promise.all([
    result.current.answerEngineQuestion(tileId, question!, 'Cool slate'),
    result.current.answerEngineQuestion(tileId, question!, 'Warm linen'),
  ]));
  expect(answer).toHaveBeenCalledExactlyOnceWith('Cool slate');
});
