// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { useAskSetController } from './useAskSetController';


// Round 15: agy Carbon review 2 of ea0917161bc5 (Appendix A, kept as written).
const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

const thumbs = vi.hoisted(() => ({
  hold: null as Promise<void> | null,
  waiting: 0,
  holdAfterTransformUndo: null as Promise<void> | null,
  afterTransformUndoWaiting: 0,
}));
vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> => {
      if (thumbs.hold) {
        thumbs.waiting += 1;
        await thumbs.hold;
      }
      return refs.map(ref => ({ ...ref, thumbnail: null }));
    },
    mutateProjectTileReferences: async (
      projId: string,
      transform: (p: LibraryProject) => LibraryProject | null,
      _reason?: unknown,
      _now?: unknown,
      _extra?: unknown,
      _more?: unknown,
      onSaved?: (saved: boolean) => void,
    ) => {
      const current = useLibraryStore.getState().projects.find(p => p.id === projId);
      if (!current) {
        onSaved?.(false);
        return { status: 'missing' as const };
      }
      const next = transform(current);
      if (!next || next === current) {
        onSaved?.(false);
        return { status: 'no-op' as const, project: current };
      }
      if (thumbs.holdAfterTransformUndo) {
        thumbs.afterTransformUndoWaiting += 1;
        await thumbs.holdAfterTransformUndo;
      }
      useLibraryStore.setState(state => ({
        projects: state.projects.map(p => (p.id === projId ? next : p)),
      }));
      onSaved?.(true);
      return { status: 'changed' as const, project: next };
    },
  };
});

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

const storage = vi.hoisted(() => ({
  composite: null as null | ((id: string, call: number) => Uint8Array | Promise<Uint8Array>),
  calls: new Map<string, number>(),
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => {
      const call = (storage.calls.get(id) ?? 0) + 1;
      storage.calls.set(id, call);
      return { width: 20, height: 20, data: storage.composite ? await storage.composite(id, call) : new Uint8Array(1600).fill(160) };
    },
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const makeProject = (count: number, titles?: readonly string[]): LibraryProject => ({
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({
    id: `photo-${i + 1}`,
    title: titles?.[i] ?? `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
});

const setPhotoCount = (count: number, titles?: readonly string[]) => {
  useLibraryStore.setState({ projects: [makeProject(count, titles)], hubProjectId: 'project' });
};

const workerStatus: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker',
  runtime: 'ready',
  provider: 'openai',
  model: 'model',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
  generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
  imageService: null,
};

beforeEach(() => {
  transport.worker = null;
  thumbs.hold = null;
  thumbs.waiting = 0;
  thumbs.holdAfterTransformUndo = null;
  thumbs.afterTransformUndoWaiting = 0;
  storage.composite = null;
  storage.calls.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  setPhotoCount(2);
  rememberProjectPhotoSelection('project', []);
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

const request = (words: string, count: number) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: count })!;
const brighter = (count = 2) => request('make every photo brighter', count);
const opaqueOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

function recorder() {
  const sent: string[] = [];
  const state = { accepted: 0, sent, accept: () => { state.accepted += 1; return (text: string) => { sent.push(text); }; } };
  return state;
}

function twoTabs() {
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
  return { first, second };
}

// ── 1A & 1B. HIGH (SPEND-CAP): startEngine worker loop only holds at top of while (current()) (:1415) ──

it('SPEND-CAP (startEngine concurrency >= 2 bypasses line 1415 holdWhileNewSetPending): sibling worker already waiting on withEngineSourceGate still switches tabs, captures tab-2, warms worker, and reserves model spend while a new set is pending', async () => {
  const { first, second } = twoTabs();
  const capture1Gate = gate();
  let captureCalls = 0;
  let prewarmCalls = 0;
  const modelHold = workerStatus.modelRouting.routine.maxCostMicrosPerCall;
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
        captureCalls += 1;
        if (captureCalls === 1) await capture1Gate.opened;
        const doc = useEditorStore.getState().document!;
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
          sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish: vi.fn(),
    },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument((id === 'tab-1' ? first : second) as never);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    prewarmPhoto: vi.fn(async () => {
      prewarmCalls += 1;
      return { version: GENERAL_IMAGE_PROTOCOL, sourceSha256: 'a'.repeat(64), warmed: true };
    }) as unknown as GeneralImageWorkerPort['prewarmPhoto'], // round 15 (lane builder): fixture shape cast for the typecheck
    spendLedger: vi.fn(async (assignmentId: string | null) => ({
      version: GENERAL_IMAGE_PROTOCOL,
      ledgerState: 'ready' as const,
      unconfirmed: [],
      assignment: {
        assignmentId: assignmentId ?? 'a1',
        allowanceMicros: 0,
        modelAllowanceMicros: modelHold * 2,
        totalAllowanceMicros: modelHold * 2,
        heldMicros: 0,
        settledMicros: 0,
        settledModelMicros: 0,
        settledImageMicros: 0,
        unconfirmedMicros: 0,
        remainingMicros: modelHold * 2,
        remainingModelMicros: modelHold * 2,
        remainingImageMicros: 0,
        calls: [],
      },
    })),
    propose: vi.fn(async req => generalImageTestTurn(req, { kind: 'question', question: 'Which color?', options: ['Blue'] })),
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: modelHold * 2, // concurrency === 2
    pace: 'until-accepted' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);

  const hook = renderHook(() => useAskSetController({ actions }));
  const engineReq = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
  await act(() => hook.result.current.startSetDraft(engineReq));
  let engineRun!: Promise<void>;
  act(() => { engineRun = hook.result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)); });
  await waitFor(() => expect(captureCalls).toBe(1));

  // New set starts while tab-1 is capturing (tab-2 is waiting on withEngineSourceGate, already past line 1415).
  setPhotoCount(2);
  const thumbGate = gate();
  thumbs.hold = thumbGate.opened;
  let prep2!: Promise<void>;
  act(() => { prep2 = hook.result.current.startSetDraft(brighter(2), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));

  // Tab-1 finishes capturing while Set 2 is pending: old set MUST NOT capture or start tab-2 during newSetPending!
  capture1Gate.open();
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  const capturesDuringPending = captureCalls;
  const prewarmsDuringPending = prewarmCalls;

  thumbs.hold = null;
  thumbGate.open();
  await act(async () => { await Promise.all([prep2, engineRun]); });

  expect({ capturesDuringPending, prewarmsDuringPending }).toEqual({ capturesDuringPending: 1, prewarmsDuringPending: 0 });
});

it('SPEND-CAP (startEngine concurrency === 1 bypasses line 1415 holdWhileNewSetPending): tab-2 awaiting spendLedger when a new set starts still switches tabs and captures tab-2 while the new set is pending', async () => {
  const { first, second } = twoTabs();
  const ledger2Gate = gate();
  let ledgerCalls = 0;
  let captureCalls = 0;
  const modelHold = workerStatus.modelRouting.routine.maxCostMicrosPerCall;
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
        captureCalls += 1;
        const doc = useEditorStore.getState().document!;
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
          sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish: vi.fn(),
    },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument((id === 'tab-1' ? first : second) as never);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null) => {
      ledgerCalls += 1;
      if (ledgerCalls === 3) await ledger2Gate.opened;
      return {
        version: GENERAL_IMAGE_PROTOCOL,
        ledgerState: 'ready' as const,
        unconfirmed: [],
        assignment: {
          assignmentId: assignmentId ?? 'a1',
          allowanceMicros: 0,
          modelAllowanceMicros: modelHold,
          totalAllowanceMicros: modelHold,
          heldMicros: 0,
          settledMicros: 0,
          settledModelMicros: 0,
          settledImageMicros: 0,
          unconfirmedMicros: 0,
          remainingMicros: modelHold,
          remainingModelMicros: modelHold,
          remainingImageMicros: 0,
          calls: [],
        },
      };
    }),
    propose: vi.fn(async req => generalImageTestTurn(req, { kind: 'question', question: 'Which color?', options: ['Blue'] })),
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: modelHold, // concurrency === 1
    pace: 'until-accepted' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);

  const hook = renderHook(() => useAskSetController({ actions }));
  const engineReq = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
  await act(() => hook.result.current.startSetDraft(engineReq));
  let engineRun!: Promise<void>;
  act(() => { engineRun = hook.result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)); });
  await waitFor(() => expect(ledgerCalls).toBeGreaterThanOrEqual(3));
  expect(captureCalls).toBe(1);

  setPhotoCount(2);
  const thumbGate = gate();
  thumbs.hold = thumbGate.opened;
  let prep2!: Promise<void>;
  act(() => { prep2 = hook.result.current.startSetDraft(brighter(2), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));

  ledger2Gate.open();
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  const capturesDuringPending = captureCalls;

  thumbs.hold = null;
  thumbGate.open();
  await act(async () => { await Promise.all([prep2, engineRun]); });

  expect(capturesDuringPending).toBe(1);
});

// ── 2. HIGH (SPEND-CAP): taskWorker.imageEdit holds AFTER reservation and throws DOMException instead of notSent ──

it('SPEND-CAP (unsent taskWorker.imageEdit held by holdWhileNewSetPending leaks reservation on Stop): cancelling the pending new set via Stop leaves imageHeldMicros / imageCostMicros stuck at $0.10 even though worker.imageEdit was called 0 times', async () => {
  const taskCtrlMod = await import('@/automationRuntime/generalImage/generalImageTaskController');
  const realCreate = taskCtrlMod.createGeneralImageTaskController;
  const createdControllers: ReturnType<typeof realCreate>[] = [];
  vi.spyOn(taskCtrlMod, 'createGeneralImageTaskController').mockImplementation((...args) => {
    const ctrl = realCreate(...args);
    createdControllers.push(ctrl);
    return ctrl;
  });

  const first = createBlankDocument(1, 1, 'First');
  useEditorStore.getState().setDocument(first);
  const firstSession = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [{ ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'First', session: firstSession }],
  });

  const paidStatus: GeneralImageWorkerStatus = {
    ...workerStatus,
    imageService: { provider: 'openai', model: 'fixture-image', executionRevision: 'fixture-v1', maxCostMicrosPerCall: 100_000 },
  };
  const authGate = gate();
  let authCalls = 0;
  let imageEditCalls = 0;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => paidStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, unconfirmed: [], assignment: null })),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      }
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
    }),
    authorizeWholePhoto: vi.fn(async req => {
      authCalls += 1;
      await authGate.opened;
      return { ...req, grantedBy: 'user-click' as const, expiresAt: Date.now() + 60_000 };
    }),
    imageEdit: vi.fn(async () => {
      imageEditCalls += 1;
      return { pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' }, summary: 'Changed.', measurements: {}, chargedMicros: 100_000, costStatus: 'actual' as const };
    }),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const,
    allowImageServices: true,
    maxImageCostMicros: 100_000,
    imageServiceName: 'openai / fixture-image',
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(paidStatus);

  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => ({
        binding: { documentId: first.id, revision: first.revision, generation: 1 },
        sourceKey: null,
        asset: { id: 'source', name: first.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
      })),
      publish: vi.fn(),
    },
    switchDocumentTab: vi.fn(async () => undefined),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  const req = readAskSetRequest('generate a beach background in all open photos', { hasOpenDocument: true, availableSetCount: 1 })!;
  await act(() => hook.result.current.startSetDraft(req));
  await act(() => hook.result.current.startEngine(askSetEngineConsentKey(setup, paidStatus)));

  const q = hook.result.current.view.tiles[0]!.engineWholePhotoQuestion!;
  expect(q).toBeTruthy();

  let auth!: Promise<void>;
  act(() => { auth = hook.result.current.authorizeEngineWholePhoto('tab-1', q); });
  await waitFor(() => expect(authCalls).toBe(1));

  setPhotoCount(2);
  const thumbGate = gate();
  thumbs.hold = thumbGate.opened;
  let prep2!: Promise<void>;
  act(() => { prep2 = hook.result.current.startSetDraft(brighter(2), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));

  // authorizeWholePhoto finishes during Set 2's read -> dispatchImageEdit reserves 100_000 micros and parks in holdWhileNewSetPending.
  authGate.open();
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  expect(imageEditCalls).toBe(0);

  // User clicks Stop during Set 2's read: Set 2 is cancelled and Set 1 survives on screen.
  act(() => hook.result.current.stop());
  thumbs.hold = null;
  thumbGate.open();
  await act(async () => { await Promise.all([prep2, auth]); });
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });

  // worker.imageEdit was NEVER called (0 calls), so the surviving Set 1 controller MUST NOT hold or charge $0.10!
  expect(imageEditCalls).toBe(0);
  const snap = createdControllers[0]!.getSnapshot();
  expect({
    imageHeldMicros: snap.imageHeldMicros,
    imageUnconfirmedMicros: snap.imageUnconfirmedMicros,
    imageCostMicros: snap.imageCostMicros,
  }).toEqual({
    imageHeldMicros: 0,
    imageUnconfirmedMicros: 0,
    imageCostMicros: 0,
  });
});

// ── 3A & 3B. HIGH (NO-DELETE / UNDO-ROUNDTRIP): changeScope skips refuseWhileBusy() across Keep & Undo commit window ──

it('NO-DELETE / UNDO-ROUNDTRIP (changeScope skips refuseWhileBusy during keepTile post-save completion): drops undoReceipt, re-drafts on top of already-saved photo-1, and Keep All overwrites photo-1 a second time', async () => {
  setPhotoCount(2);
  rememberProjectPhotoSelection('project', ['photo-1']);
  const saveFinishGate = gate();
  let saveCommittedToStore = 0;
  let saveCounter = 0;
  const savedPhoto1Calls: string[] = [];
  vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (projId, beforeRef, _doc, _actions, _fidelity, opts) => {
    opts?.assertMaySave?.();
    saveCounter += 1;
    const prevTileId = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'handle';
    if (beforeRef.id === 'photo-1') savedPhoto1Calls.push(`${prevTileId}->kept-${saveCounter}`);
    const savedRef: LibraryDocumentRef = {
      ...beforeRef,
      revisionAtAdd: saveCounter,
      source: { kind: 'snapshot', tileDocumentId: `kept-${saveCounter}` },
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
    saveCommittedToStore += 1;
    if (saveCounter === 1) await saveFinishGate.opened;
    return savedRef;
  });

  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(brighter(2), 'selection'));

  let keeping!: Promise<void>;
  act(() => { keeping = hook.result.current.keepTile('photo-1'); });
  await waitFor(() => expect(saveCommittedToStore).toBe(1));

  // User switches scope to 'project' via enabled Scope <select> (AskSetReviewSurface.tsx:694; changeScope skips refuseWhileBusy).
  // Round 15 (lane builder): changeScope now goes through refuseWhileBusy, so the switch during the Keep is refused and
  // the person switches again once it finished. The assertions below are Carbon's, unchanged.
  act(() => hook.result.current.changeScope('project'));
  expect(hook.result.current.view.scope).toBe('selection');

  saveFinishGate.open();
  await act(async () => { await keeping; });
  act(() => hook.result.current.changeScope('project'));
  await waitFor(() => expect(hook.result.current.view.scope).toBe('project'));
  await waitFor(() => expect(hook.result.current.view.preparing).toBe(false));

  const statusAfterRescope = hook.result.current.view.tiles[0]!.status;
  const canUndoAfterRescope = hook.result.current.view.tiles[0]!.canUndo;
  await act(() => hook.result.current.keepAll());

  // photo-1 was already saved once; Keep All on the rescoped set MUST NOT overwrite photo-1 a second time!
  expect({
    statusAfterRescope,
    canUndoAfterRescope,
    savedPhoto1Calls,
  }).toEqual({
    statusAfterRescope: 'kept',
    canUndoAfterRescope: true,
    savedPhoto1Calls: ['tile-1->kept-1'],
  });
});

it('NO-DELETE / UNDO-ROUNDTRIP (changeScope skips refuseWhileBusy during undoTile post-transform completion): reverts photo-1 on disk while leaving rescoped UI tile permanently stuck as kept', async () => {
  setPhotoCount(2);
  rememberProjectPhotoSelection('project', ['photo-1']);
  let saveCounter = 0;
  vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (projId, beforeRef, _doc, _actions, _fidelity, opts) => {
    opts?.assertMaySave?.();
    saveCounter += 1;
    const prevTileId = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'handle';
    const savedRef: LibraryDocumentRef = {
      ...beforeRef,
      revisionAtAdd: saveCounter,
      source: { kind: 'snapshot', tileDocumentId: `kept-${beforeRef.id}` },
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

  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(brighter(2), 'selection'));
  await act(() => hook.result.current.keepTile('photo-1'));

  const undoCommitGate = gate();
  thumbs.holdAfterTransformUndo = undoCommitGate.opened;
  let undoing!: Promise<void>;
  act(() => { undoing = hook.result.current.undoTile('photo-1'); });
  await waitFor(() => expect(thumbs.afterTransformUndoWaiting).toBe(1));

  // Round 15 (lane builder): refused while the Undo runs (refuseWhileBusy); switched again once it finished.
  act(() => hook.result.current.changeScope('project'));
  expect(hook.result.current.view.scope).toBe('selection');

  thumbs.holdAfterTransformUndo = null;
  undoCommitGate.open();
  await act(async () => { await undoing; });
  act(() => hook.result.current.changeScope('project'));
  await waitFor(() => expect(hook.result.current.view.scope).toBe('project'));
  await waitFor(() => expect(hook.result.current.view.preparing).toBe(false));

  const storedSource = useLibraryStore.getState().projects[0]!.documents[0]!.source;
  const storedTileId = storedSource.kind === 'snapshot' ? storedSource.tileDocumentId : null;
  const tileStatus = hook.result.current.view.tiles[0]!.status;
  expect(storedTileId === 'kept-photo-1' ? 'kept' : 'ready').toBe(tileStatus);
});

// ── 4A & 4B. MEDIUM (UNDO-ROUNDTRIP, incomplete Round 1 Finding 2): non-draftable reference/scene tiles not excluded from 'all' log entries ──

it('UNDO-ROUNDTRIP (reference-photo set silent skipped-log corruption): whole-set words -> skip #2 -> "undo that" matches unskipped reference photo #1, silently strips skipped #2 words, and sends zero reply', async () => {
  setPhotoCount(2);
  storage.composite = id => opaqueOf(id === 'tile-1' ? 180 : 120);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('match these to the first photo', 2)));
  expect(hook.result.current.view.tiles[0]!.isReferenceSource).toBe(true);
  const baseWarmth2 = hook.result.current.view.tiles[1]!.warmthScore;

  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  const warm2 = hook.result.current.view.tiles[1]!.warmthScore;
  expect(warm2).toBeGreaterThan(baseWarmth2);

  await act(() => hook.result.current.handleFollowUp('skip #2'));

  const undo = recorder();
  await act(() => hook.result.current.handleFollowUp('undo that', undo.accept));
  await act(() => hook.result.current.handleFollowUp('include #2'));

  expect({
    undoReply: undo.sent,
    warmthAfterInclude: hook.result.current.view.tiles[1]!.warmthScore,
  }).toEqual({
    undoReply: [COPY.replyNothingToUndo],
    warmthAfterInclude: warm2,
  });
});

it('UNDO-ROUNDTRIP (reference-photo set exhausted whole-set entry): "make #2 warmer" -> "make them all darker" -> "undo #2" leaves phantom live entry on #1 so "undo that" fails to undo #2 warmer and sends zero reply', async () => {
  setPhotoCount(2);
  storage.composite = id => opaqueOf(id === 'tile-1' ? 180 : 120);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('match these to the first photo', 2)));
  const baseWarmth2 = hook.result.current.view.tiles[1]!.warmthScore;

  await act(() => hook.result.current.handleFollowUp('make #2 warmer'));
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBeGreaterThan(baseWarmth2);
  await act(() => hook.result.current.handleFollowUp('make them all darker'));
  await act(() => hook.result.current.handleFollowUp('undo #2'));

  const undo = recorder();
  await act(() => hook.result.current.handleFollowUp('undo that', undo.accept));
  expect(undo.sent.length).toBeGreaterThan(0);
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBe(baseWarmth2);
});
