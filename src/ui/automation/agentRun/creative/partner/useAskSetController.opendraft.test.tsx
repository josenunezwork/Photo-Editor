// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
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
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

/** Every engine task controller the set creates, and which were stopped or disposed. */
const controllers = vi.hoisted(() => ({ created: [] as object[], disposed: new Set<object>(), stopped: new Set<object>() }));
vi.mock('@/automationRuntime/generalImage/generalImageTaskController', async importOriginal => {
  const actual = await importOriginal<typeof import('@/automationRuntime/generalImage/generalImageTaskController')>();
  return {
    ...actual,
    createGeneralImageTaskController: (...args: Parameters<typeof actual.createGeneralImageTaskController>) => {
      const controller = actual.createGeneralImageTaskController(...args);
      const dispose = controller.dispose.bind(controller);
      const stop = controller.stop.bind(controller);
      controller.dispose = () => { controllers.disposed.add(controller); dispose(); };
      controller.stop = () => { controllers.stopped.add(controller); stop(); };
      controllers.created.push(controller);
      return controller;
    },
  };
});

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({
  createGeneralImageWorkerClient: () => transport.worker,
}));

beforeEach(() => {
  transport.worker = null;
  controllers.created.length = 0;
  controllers.disposed.clear();
  controllers.stopped.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  let next = 0;
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        next += 1;
        return `blob:preview-${next}`;
      }
      static revokeObjectURL() {}
    },
  );
});

afterEach(() => {
  cleanup();
  generalImageSessionSetup.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setupTwoOpenTabs() {
  const first = createBlankDocument(1, 1, 'First');
  const second = createBlankDocument(1, 1, 'Second');
  useEditorStore.getState().setDocument(first);
  const firstSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(second);
  const secondSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(first);
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [
      { ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'First', session: firstSession },
      { ...createEmptyDocumentTab('tab-2'), kind: 'document', title: 'Second', session: secondSession },
    ],
  });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  return { first, second };
}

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

it('a later engine run, failed or not, leaves a ready draft from run 1 open and keepable', async () => {
  const { first, second } = setupTwoOpenTabs();
  let failNextStatus = false;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => {
      if (failNextStatus) {
        failNextStatus = false;
        throw new Error('temporary status failure');
      }
      return workerStatus;
    }),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Adjust.',
      });
    }),
    experiment: vi.fn(async () => ({
      kind: 'candidate' as const,
      pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' },
      report: { summary: 'Changed.', measurements: {} },
    })),
    imageEdit: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;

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
  generalImageConnection.paired(workerStatus);

  const publish = vi.fn(async ({ binding }: { binding: { documentId: string; revision: number; generation: number } }) => {
    const before = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Keep', before, { ...before, name: 'Kept' });
    return { status: 'published' as const, historyEntryId: 'keep', layerId: 'layer', form: 'replacement' as const, binding, sourceKey: null };
  });
  let secondCaptures = 0;
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        if (doc === second) {
          secondCaptures += 1;
          if (secondCaptures === 1) return null; // Photo 2's capture fails in run 1 only.
        }
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
          sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish,
    },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument(id === 'tab-1' ? first : second);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;

  const intent = readAskSetRequest('replace the background in all open photos with a beach', {
    hasOpenDocument: true,
    availableSetCount: 2,
  })!;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
  const consent = askSetEngineConsentKey(setup, workerStatus);

  // Run 1: photo 1 ends with a ready engine draft waiting for Keep; photo 2's capture fails.
  await act(() => result.current.startEngine(consent));
  await waitFor(() => expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy());
  const draft = result.current.view.tiles[0]!;
  // The draft waits for the person: it turns 'ready' (keepable) once its preview has been shown.
  expect(draft).toMatchObject({ engineDraft: true, engineTaskOpen: true });
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'error', engineRetry: true });
  expect(controllers.created).toHaveLength(1);
  const draftController = controllers.created[0]!;

  // Retry photo 2; its run fails on a transient status error.
  act(() => {
    expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true);
  });
  failNextStatus = true;
  await act(() => result.current.startEngine(consent));
  expect(result.current.view.tiles[0]).toMatchObject({ status: draft.status, engineDraft: true, afterUrl: draft.afterUrl });

  // The next run succeeds on photo 2.
  await act(() => result.current.startEngine(consent));
  await waitFor(() => expect(result.current.view.tiles[1]?.afterUrl).toBeTruthy());
  expect(result.current.view.tiles[1]).toMatchObject({ engineDraft: true });

  // Photo 1's run-1 draft is untouched: same preview, still a ready engine draft, controller alive.
  expect(result.current.view.tiles[0]).toMatchObject({ status: draft.status, engineDraft: true, afterUrl: draft.afterUrl });
  expect(controllers.disposed.has(draftController)).toBe(false);
  expect(controllers.stopped.has(draftController)).toBe(false);

  const tile = result.current.view.tiles[0]!;
  await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
  expect(result.current.view.tiles[0]?.status).toBe('ready');
  useEditorStore.getState().setDocument(first);
  useDocumentTabsStore.setState({ activeTabId: 'tab-1' });
  await act(() => result.current.keepTile(tile.id));
  expect(publish).toHaveBeenCalled();
  expect(publish.mock.calls.every(([request]) => request.binding.documentId === first.id)).toBe(true);
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});

it('a move that closes a finished set with an unkept engine draft says the draft was discarded, not that a run stopped', async () => {
  const { first, second } = setupTwoOpenTabs();
  transport.worker = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' })
      : generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Adjust.',
      })),
    experiment: vi.fn(async () => ({
      kind: 'candidate' as const,
      pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' },
      report: { summary: 'Changed.', measurements: {} },
    })),
    imageEdit: vi.fn(),
    cancel: vi.fn(async () => undefined),
  } satisfies GeneralImageWorkerPort;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-complete' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);
  const showToast = vi.fn();
  const actions = {
    applyAskSetFullSize: vi.fn(),
    showToast,
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
      }),
      publish: vi.fn(),
    },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument(id === 'tab-1' ? first : second);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(readAskSetRequest('replace the background in all open photos with a beach', {
    hasOpenDocument: true,
    availableSetCount: 2,
  })!));
  await act(() => result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)));
  await waitFor(() => expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy());
  const tile = result.current.view.tiles[0]!;
  await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
  expect(result.current.view.tiles[0]).toMatchObject({ status: 'ready', engineDraft: true });
  expect(result.current.view.engineRunning).toBeFalsy();

  // Ask seated on a project closes the open-photos set: the run had ended, so only the unkept draft was lost.
  act(() => { useAgentWorkspaceStore.setState({ projectScopeId: 'elsewhere' }); });
  expect(result.current.view.open).toBe(false);
  expect(showToast).toHaveBeenCalledExactlyOnceWith(ASK_SET_REVIEW_COPY.retiredByMove('seated-on-project', 0, false), 'info');
});
