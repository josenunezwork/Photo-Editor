// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { requestAskSetFix, takeAskSetFix } from '@/lib/shell/askSetFixRequest';
import { photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askProjectRepeatFix } from './askProjectRepeatFix';
import { ASK_SET_REVIEW_COPY } from './askSetReviewCopy';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { useAskSetController } from './useAskSetController';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const hub = vi.hoisted(() => ({ opened: [] as unknown[] }));
vi.mock('@/lib/shell/projectHub', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/shell/projectHub')>(),
  openProjectHub: (request: unknown) => { hub.opened.push(request); },
}));

const transport = vi.hoisted(() => ({ worker: null as unknown, clients: 0 }));
vi.mock('@/lib/automation/generalImage/client', () => ({
  createGeneralImageWorkerClient: () => { transport.clients += 1; return transport.worker; },
}));

// Five photos: the kept one (photo-1), three held for the same reason, and one held for another reason.
const project: LibraryProject = {
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: 5 }, (_, i) => ({
    id: `photo-${i + 1}`,
    title: `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
};
const held = [
  { refId: 'photo-2', reason: 'overlay-text' },
  { refId: 'photo-3', reason: 'overlay-text' },
  { refId: 'photo-4', reason: 'overlay-text' },
  { refId: 'photo-5', reason: 'margin-text' },
] as const;
const repeatInput = (madeBy: 'device' | 'engine', words: string) => ({
  projectId: project.id, jobId: 'job', keptRefId: 'photo-1', reason: 'overlay-text' as const, held,
  kept: { words, madeBy }, perPhotoCostMicros: 40_000,
});

const workerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker',
  runtime: 'ready' as const,
  provider: 'openai',
  model: 'model',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
  generativeReview: {
    version: 'general-image-generative-review-v1' as const,
    executionRevision: 'direct-expert-generative-review-v1' as const,
    ready: true,
  },
  imageService: null,
};

beforeEach(() => {
  hub.opened = [];
  transport.worker = null;
  transport.clients = 0;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  // Whatever the grid has selected, the repeat drafts only the plan's photos.
  rememberProjectPhotoSelection(project.id, ['photo-5']);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${String(next)}`; }
    static revokeObjectURL() {}
  });
});

afterEach(() => {
  cleanup();
  generalImageSessionSetup.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('an on-device plan for three held photos drafts exactly those three, keeps nothing and returns to the project', async () => {
  const plan = askProjectRepeatFix(repeatInput('device', 'put every product on white'));
  expect(plan).toMatchObject({ kind: 'set', needsConsent: false, refIds: ['photo-2', 'photo-3', 'photo-4'] });
  const applyAskSetFullSize = vi.fn();
  const actions = { applyAskSetFullSize } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));

  let outcome: Awaited<ReturnType<typeof result.current.repeatKeptFix>> = null;
  await act(async () => { outcome = await result.current.repeatKeptFix(plan!); });

  expect(outcome).toEqual({ count: 3, needsConsent: false });
  expect(result.current.view.tiles.map(tile => tile.projectRefId)).toEqual(['photo-2', 'photo-3', 'photo-4']);
  expect(result.current.view.tiles.every(tile => tile.status !== 'kept' && tile.status !== 'needs-engine')).toBe(true);
  expect(applyAskSetFullSize).not.toHaveBeenCalled();
  expect(useLibraryStore.getState().projects[0]).toBe(project);
  expect(hub.opened).toEqual([{ section: 'projects', projectId: project.id }]);
});

const measuredFix = (exposureMilliEv: number, sourceKey = photoMeasurementSourceKey(project.documents[1]!)) =>
  ({ sourceKey, operations: [{ kind: 'exposure' as const, exposureMilliEv }] });

it('a measured plan drafts its own value on each unchanged photo, leaves a changed one alone and reaches no engine', async () => {
  const intent = {
    originalText: 'Match the brightness', summaryLabel: 'Match the brightness', scope: 'selection', subjectFilter: 'all', backgroundFill: null,
    toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: null,
    photoOperations: { 'photo-2': measuredFix(300), 'photo-3': measuredFix(300, 'an earlier version') },
  } as const;
  expect(requestAskSetFix({ projectId: project.id, refIds: ['photo-2'], intent: { ...intent, engineStepWords: 'remove it' } })).toBe(false);
  for (const wrong of [2001, NaN, Infinity]) expect(requestAskSetFix({ projectId: project.id, refIds: ['photo-2'], intent: { ...intent, photoOperations: { 'photo-2': measuredFix(wrong) } } })).toBe(false);
  expect(requestAskSetFix({ projectId: project.id, refIds: ['photo-4'], intent })).toBe(false);
  expect(takeAskSetFix(project.id)).toBeNull();
  const applyAskSetFullSize = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: { applyAskSetFullSize } as unknown as CanvasActions }));
  await act(async () => { await result.current.repeatKeptFix({
    kind: 'set', needsConsent: false, projectId: project.id, jobId: '', reason: 'unknown', words: intent.originalText, refIds: ['photo-2', 'photo-3'], count: 2, intent,
  }); });
  expect(result.current.view.tiles.map(tile => tile.projectRefId)).toEqual(['photo-2', 'photo-3']);
  expect(result.current.view.tiles.map(tile => tile.note === ASK_SET_REVIEW_COPY.noteMeasuredChanged)).toEqual([false, true]);
  expect(result.current.view.tiles[1]!.checked).toBe(false);
  expect(result.current.view.tiles.every(tile => tile.status !== 'kept' && tile.status !== 'needs-engine')).toBe(true);
  expect(applyAskSetFullSize).not.toHaveBeenCalled();
  expect(transport.clients).toBe(0);
  expect(useLibraryStore.getState().projects[0]).toBe(project);
});

it.each([
  ['Keep label colors unchanged', ASK_PROJECT_COPY.briefBlocked],
  ['Keep colors unchanged', ASK_SET_REVIEW_COPY.replyMeasuredInstructed('Keep colors unchanged')],
])('a measured plan drafts nothing when the project says: %s', async (line, answer) => {
  const guarded = { ...project, brief: { objective: '', keep: [line], avoid: [], successChecks: [], updatedAt: 1 } };
  useLibraryStore.setState({ projects: [guarded] });
  const reply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: {} as CanvasActions }));
  await act(async () => { await result.current.repeatKeptFix({
    kind: 'set', needsConsent: false, projectId: project.id, jobId: '', reason: 'unknown', words: 'Match the brightness', refIds: ['photo-2'], count: 1,
    intent: {
      originalText: 'Match the brightness', summaryLabel: 'Match the brightness', scope: 'selection', subjectFilter: 'all', backgroundFill: null,
      toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: null, photoOperations: { 'photo-2': measuredFix(300) },
    },
  }, reply); });
  expect(result.current.view.tiles).toEqual([]);
  expect(reply).toHaveBeenCalledWith(answer, false);
});

it('an engine plan sends nothing until the sharing and spend prompt is accepted, and it counts 3 with the total', { timeout: 30_000 }, async () => {
  const propose = vi.fn(async (request: Parameters<GeneralImageWorkerPort['propose']>[0]) =>
    generalImageTestTurn(request, { kind: 'question', question: 'Which product?', options: ['Left', 'Right'] }));
  transport.worker = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose,
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  } satisfies GeneralImageWorkerPort;
  const setup = {
    pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 30_000, pace: 'until-accepted' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);
  const docs = project.documents.map(ref => createBlankDocument(1, 1, ref.title));
  const capture = vi.fn(async () => {
    const doc = useEditorStore.getState().document!;
    return {
      binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
      sourceKey: null,
      asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
    };
  });
  const actions = {
    applyAskSetFullSize: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn(async (source: { tileDocumentId: string }, visit: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
      const doc = docs[Number(source.tileDocumentId.replace('tile-', '')) - 1]!;
      const editor = useEditorStore.getState();
      const previous = editor.captureDocumentSession();
      editor.setDocument(doc);
      try { return await visit({ documentId: doc.id, assertActive: () => {} }); } finally {
        if (previous) editor.restoreDocumentSession(previous); else editor.setDocument(null);
      }
    }),
    generalImage: { capture, publish: vi.fn() },
  } as unknown as CanvasActions;

  // The modules a Run loads first, loaded now, so a Run started without the prompt would reach the engine at once.
  await Promise.all([
    import('@/automationRuntime/generalImage/generalImageTaskController'),
    import('@/automationRuntime/generalImage/generalImageWorkerDeliveryGate'),
    import('@/automationRuntime/generalImage/generalImageFollowupController'),
    import('@/automationRuntime/generalImage/generalImageActiveItemSlots'),
    import('@/automationRuntime/generalImage/generalImageAssignmentCoordinator'),
    import('./askSetEngineCanvas'),
    import('@/lib/automation/core/digest'),
  ]);
  const plan = askProjectRepeatFix(repeatInput('engine', 'remove the price sticker'));
  expect(plan).toMatchObject({ kind: 'needs-consent', needsConsent: true, count: 3, total: 120_000 });
  const { result } = renderHook(() => useAskSetController({ actions }));
  let outcome: Awaited<ReturnType<typeof result.current.repeatKeptFix>> = null;
  await act(async () => { outcome = await result.current.repeatKeptFix(plan!); });
  // Long enough for a Run started without the prompt to have opened its engine connection.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });

  // Queued for the engine and waiting at the set's own prompt: the prompt's count is these 3 photos, and its total
  // is the same 3 × per-photo estimate as the plan's. Nothing was captured or sent, and Ask stays open on it.
  expect(outcome).toEqual({ count: 3, needsConsent: true });
  const waiting = result.current.view.tiles.filter(tile => tile.status === 'needs-engine' && !tile.skipped && !tile.engineTaskOpen);
  expect(waiting.map(tile => tile.projectRefId)).toEqual(['photo-2', 'photo-3', 'photo-4']);
  expect(waiting.length * 40_000).toBe(plan!.kind === 'needs-consent' ? plan!.total : -1);
  expect(result.current.view.engineStarted).toBe(false);
  expect(transport.clients).toBe(0);
  expect(capture).not.toHaveBeenCalled();
  expect(propose).not.toHaveBeenCalled();
  expect(hub.opened).toEqual([]);

  // Accepting the prompt is what sends them.
  await act(async () => { await result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)); });
  expect(propose).toHaveBeenCalled();
});

it('a repeat stopped before it drafts counts nothing, even when the set before it drafted the same photos', async () => {
  const plan = askProjectRepeatFix(repeatInput('device', 'put every product on white'));
  const actions = { applyAskSetFullSize: vi.fn() } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(async () => { await result.current.repeatKeptFix(plan!); });
  expect(result.current.view.tiles.map(tile => tile.projectRefId)).toEqual(['photo-2', 'photo-3', 'photo-4']);
  hub.opened = [];

  let outcome: Awaited<ReturnType<typeof result.current.repeatKeptFix>> | undefined;
  await act(async () => {
    const pending = result.current.repeatKeptFix(plan!);
    result.current.stop();
    outcome = await pending;
  });

  // The earlier set's tiles for the same photos are not this repeat's drafts: no count, no trip to the project.
  expect(outcome).toBeNull();
  expect(hub.opened).toEqual([]);
});
