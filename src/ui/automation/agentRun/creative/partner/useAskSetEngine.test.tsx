// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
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
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { useAskSetController } from './useAskSetController';

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

afterEach(() => { cleanup(); generalImageSessionSetup.clear(); vi.restoreAllMocks(); });

it.each(['unchanged', 'changed', 'stopped', 'stopped-thumbnail', 'clarified', 'whole-photo', 'superseded'] as const)('checks the set engine lifecycle (%s)', async scenario => {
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
  const experiments = new Map<string, number>();
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => {
      const count = experiments.get(request.taskId) ?? 0;
      if (request.role === 'critic') {
        if (scenario === 'superseded' && count === 1) {
          await critiqueGate;
          return generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'Adjust further.', issues: ['Needs more warmth.'] });
        }
        return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] });
      }
      if (wholePhoto) {
        return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Replace the background.',
          sourceAssetId: 'source', maskAssetId: null, explanation: 'Replace the background.' });
      }
      if (scenario === 'clarified' && !request.userDirections.length) {
        return generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] });
      }
      const program = scenario === 'superseded' && count > 0 ? 'def edit(images, context): return images["source"].copy()'
        : 'def edit(images, context): return images["source"]';
      return generalImageTestTurn(request, { kind: 'experiment', program, explanation: 'Adjust.' });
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
  const intent = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 });
  if (!intent) throw new Error('No set request');
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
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
  expect(result.current.view.tiles[0]?.status).toBe('undone');
});
