// @vitest-environment jsdom
// Round 12: agy Carbon review-2 of 5e93beabc360 (Appendix A, run red: 8 failed there, 6 still failed on the round-12
// tree before its Carbon fixes). Each test name states the defect it reproduced; each assertion states the behaviour.
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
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
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { useAskSetController } from './useAskSetController';

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

const ops = vi.hoisted(() => ({
  failRender: null as null | ((rgba0: number) => boolean),
}));
vi.mock('@/ui/canvas/agent/partner/askSetWorkerOps', async importOriginal => {
  const real = await importOriginal<typeof import('@/ui/canvas/agent/partner/askSetWorkerOps')>();
  return {
    ...real,
    renderSetTilePreviewInWorker: async (payload: Parameters<typeof real.renderSetTilePreviewInWorker>[0]) => {
      if (ops.failRender?.(payload.rgba[0]!)) throw new Error('worker render failed');
      return real.renderSetTilePreviewInWorker(payload);
    },
  };
});

const thumbs = vi.hoisted(() => ({ hold: null as Promise<void> | null, waiting: 0 }));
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

const workerStatus = {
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

beforeEach(() => {
  transport.worker = null;
  ops.failRender = null;
  thumbs.hold = null;
  thumbs.waiting = 0;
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
const cooler = (count = 2) => request('make every photo cooler', count);
const pixelsOf = (value: number) => new Uint8Array(1600).fill(value);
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

function mockSaveWithVersions() {
  let saveCounter = 0;
  return vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (projId, beforeRef, _doc, _actions, _fidelity, opts) => {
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
}

// ── 1. HIGH (NO-DELETE): Deferred reviewRevisionRef tear-down lets in-flight Keep commit onto replaced set ──

it('NO-DELETE (in-flight Keep unfenced during newSetPending): starting a new set while Keep is applying overwrites stored project photo during the new set thumbnail read', async () => {
  setPhotoCount(2);
  const saveSpy = mockSaveWithVersions();
  const applyGate = gate();
  let applyStarted = 0;
  const actions = {
    applyAskSetFullSize: vi.fn(async () => {
      applyStarted += 1;
      await applyGate.opened;
      return createBlankDocument(20, 20, 'Kept');
    }),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));

  // User clicks Keep on photo-1; full-size apply is in flight (has not saved yet).
  let keeping!: Promise<void>;
  act(() => { keeping = hook.result.current.keepTile('photo-1'); });
  await waitFor(() => expect(applyStarted).toBe(1));
  expect(saveSpy).not.toHaveBeenCalled();

  // Before Keep finishes, user replaces the review with a brand-new set draft ("make every photo cooler");
  // the new set's library thumbnail read is currently in flight (newSetPendingRef is active).
  const thumbGate = gate();
  thumbs.hold = thumbGate.opened;
  let nextSet!: Promise<void>;
  act(() => { nextSet = hook.result.current.startSetDraft(cooler(2)); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));

  // Old set's in-flight apply finishes during the new set's thumbnail read: it was superseded at the lifecycle
  // moment and MUST NOT commit saveProjectEdit onto stored photo-1!
  applyGate.open();
  await act(async () => { await keeping; });
  thumbs.hold = null;
  thumbGate.open();
  await act(async () => { await nextSet; });

  expect(saveSpy).not.toHaveBeenCalled();
  expect(useLibraryStore.getState().projects[0]!.documents[0]!.source).toEqual({
    kind: 'snapshot',
    tileDocumentId: 'tile-1',
  });
});

// ── 2. DESIGN (UNDO-ROUNDTRIP, incomplete Round 1 Finding 2 fix): lastChangeKindRef never updates on Undo ──

it('UNDO-ROUNDTRIP (Keep + Undo Keep leaves lastChangeKindRef stuck on keep, silently stripping skipped photo log entry with zero reply)', async () => {
  setPhotoCount(2);
  mockSaveWithVersions();
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));

  // Give #2 warmth, then skip #2.
  await act(() => hook.result.current.handleFollowUp('make #2 warmer'));
  const warmth = hook.result.current.view.tiles[1]!.warmthScore;
  expect(warmth).toBeGreaterThan(0);
  await act(() => hook.result.current.handleFollowUp('skip #2'));

  // Keep #1, then undo #1's Keep.
  await act(() => hook.result.current.keepTile('photo-1'));
  await act(() => hook.result.current.handleFollowUp('undo that'));
  expect(hook.result.current.view.tiles[0]!.status).toBe('ready');

  // Now no Keep is active and the only live log entry belongs to skipped #2:
  // "undo that" must say "There was nothing to undo." and preserve skipped #2's warmth!
  const secondUndo = recorder();
  await act(() => hook.result.current.handleFollowUp('undo that', secondUndo.accept));
  await act(() => hook.result.current.handleFollowUp('include #2'));
  expect({ reply: secondUndo.sent, warmthAfterInclude: hook.result.current.view.tiles[1]!.warmthScore }).toEqual({
    reply: [COPY.replyNothingToUndo],
    warmthAfterInclude: warmth,
  });
});

it('UNDO-ROUNDTRIP (Keep + Undo Keep + skip #1 refuses valid whole-set undo on #2)', async () => {
  setPhotoCount(2);
  mockSaveWithVersions();
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  const baselineWarmth = hook.result.current.view.tiles[1]!.warmthScore;

  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBeGreaterThan(baselineWarmth);

  // Keep #1, undo #1's Keep, then skip #1.
  await act(() => hook.result.current.keepTile('photo-1'));
  await act(() => hook.result.current.undoTile('photo-1'));
  await act(() => hook.result.current.handleFollowUp('skip #1'));

  // #2 is still unkept, unskipped, and carrying "make them all warmer": "undo that" must undo it!
  const undoWords = recorder();
  await act(() => hook.result.current.handleFollowUp('undo that', undoWords.accept));
  expect(undoWords.sent).not.toContain(COPY.replyNothingToUndo);
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBe(baselineWarmth);
});

it('UNDO-ROUNDTRIP (after all log words are undone, liveTargets null falls back to stale #3 lastChangedOrdinals and skips #3 alone)', async () => {
  setPhotoCount(3);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(3)));

  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  await act(() => hook.result.current.handleFollowUp('make #3 darker'));
  await act(() => hook.result.current.handleFollowUp('undo that')); // undoes #3 darker
  await act(() => hook.result.current.handleFollowUp('undo that')); // undoes whole-set warmer across #1, #2, #3

  // All follow-up words are undone; #1, #2, #3 are identical ready drafts of the initial set request.
  // One more "undo that" must NOT single out #3 alone from the stale step-2 snapshot!
  await act(() => hook.result.current.handleFollowUp('undo that'));
  const skipped = hook.result.current.view.tiles.map(t => t.skipped);
  expect(new Set(skipped).size).toBe(1);
});

// ── 3. MEDIUM (NO-DELETE): Retry after Stop on an unsettled whole-set tone match leaves 0-op photos checked & Keep All overwrites them on disk ──

it('NO-DELETE (unsettled tone Retry skips deliveredTileTone): Retry after Stop leaves 0-operation photos checked and Keep All overwrites unmodified project photos on disk', async () => {
  const levels: Record<string, number> = { 'tile-1': 140, 'tile-2': 170, 'tile-3': 150 };
  setPhotoCount(3);
  storage.composite = id => opaqueOf(levels[id]!);

  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const settleGate = gate();
  let photo1Renders = 0;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (signal && payload.rgba[0] === 140) {
      photo1Renders += 1;
      if (photo1Renders === 2) await settleGate.opened;
    }
    return realRender(payload, signal);
  });

  const savedWithZeroOps: string[] = [];
  let currentApplyingOpsCount = -1;
  vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (_projId, ref) => {
    if (currentApplyingOpsCount === 0) savedWithZeroOps.push(ref.id);
    return ref;
  });
  const actions = {
    applyAskSetFullSize: vi.fn(async (req: { readonly operations: readonly unknown[]; readonly backgroundFill: unknown; readonly toneAdjustment: unknown }) => {
      currentApplyingOpsCount = req.operations.length + (req.backgroundFill ? 1 : 0) + (req.toneAdjustment ? 1 : 0);
      return createBlankDocument(20, 20, 'Kept');
    }),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request('make all the photos match each other', 3)); });
  await waitFor(() => expect(photo1Renders).toBe(2));

  // Stop during settle pass marks all 3 tiles "Stopped before this draft was finished. Try again to finish it."
  act(() => hook.result.current.stop());
  settleGate.open();
  await act(() => prep);

  // User follows "Try again to finish it" on all 3 tiles, then clicks Keep All.
  for (let i = 0; i < 3; i += 1) {
    act(() => { expect(hook.result.current.retryTile(`photo-${i + 1}`)).toBe(true); });
    await waitFor(() => expect(hook.result.current.view.tiles[i]!.status).toBe('ready'));
  }
  await act(() => hook.result.current.keepAll());

  // photo-3 (150, the set median) has 0 operations (already matches): Keep All must NOT overwrite it on disk with an empty edit!
  expect(savedWithZeroOps).toEqual([]);
});

// ── 4. MEDIUM (SPEND-CAP / busy): Engine question replies run during newSetPending & Stop during newSetPending leaves active engine run spending ──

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

function tabActions(first: unknown, second: unknown) {
  return {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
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
}

it('SPEND-CAP / busy (answerEngineQuestion unlocked during newSetPending): answering an old engine question while a new set prepares dispatches a paid worker call on the replaced set', async () => {
  const { first, second } = twoTabs();
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null) => ({
      version: GENERAL_IMAGE_PROTOCOL,
      ledgerState: 'ready' as const,
      unconfirmed: [],
      assignment: {
        assignmentId: assignmentId ?? 'a1',
        allowanceMicros: 0,
        modelAllowanceMicros: 1_000_000,
        totalAllowanceMicros: 1_000_000,
        heldMicros: 0,
        settledMicros: 1_000,
        settledModelMicros: 1_000,
        settledImageMicros: 0,
        unconfirmedMicros: 0,
        remainingMicros: 999_000,
        remainingModelMicros: 999_000,
        remainingImageMicros: 0,
        calls: [],
      },
    })),
    propose: vi.fn(async req => generalImageTestTurn(req, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] })),
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-accepted' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);

  const hook = renderHook(() => useAskSetController({ actions: tabActions(first, second) }));
  const engineReq = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
  await act(() => hook.result.current.startSetDraft(engineReq));
  const consent = askSetEngineConsentKey(setup, workerStatus);
  await act(() => hook.result.current.startEngine(consent));
  const pending = hook.result.current.view.tiles[0]!;
  expect(pending.engineQuestion?.text).toBe('Which color?');
  const callsAfterInitialRun = vi.mocked(worker.propose).mock.calls.length;

  // Start a new project set whose thumbnail read is held (newSetPendingRef is set; old tiles are supposed to be locked).
  setPhotoCount(2);
  const thumbGate = gate();
  thumbs.hold = thumbGate.opened;
  let prep2!: Promise<void>;
  act(() => { prep2 = hook.result.current.startSetDraft(brighter(2), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));

  // Submitting the old tile's engine question form (still enabled in AskSetReviewSurface.tsx:473-483!) during newSetPending
  // MUST be refused like every other action, never firing a paid worker.propose call on the replaced set!
  await act(() => hook.result.current.answerEngineQuestion(pending.id, pending.engineQuestion!, 'Blue'));

  thumbs.hold = null;
  thumbGate.open();
  await act(() => prep2);

  expect(vi.mocked(worker.propose).mock.calls.length).toBe(callsAfterInitialRun);
});

it('SPEND-CAP (Stop during newSetPending fails to stop an active engine run): Stop leaves Set 1 engine run dispatching paid calls', async () => {
  const { first, second } = twoTabs();
  const proposeGate = gate();
  let proposeCalls = 0;
  const modelHold = workerStatus.modelRouting.routine.maxCostMicrosPerCall;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null) => ({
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
    })),
    propose: vi.fn(async req => {
      proposeCalls += 1;
      if (proposeCalls === 1) await proposeGate.opened;
      return generalImageTestTurn(req, { kind: 'question', question: 'Which color?', options: ['Blue'] });
    }),
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: modelHold, // concurrency === 1 so tab-2 only starts after tab-1 finishes
    pace: 'until-accepted' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);

  const hook = renderHook(() => useAskSetController({ actions: tabActions(first, second) }));
  const engineReq = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
  await act(() => hook.result.current.startSetDraft(engineReq));
  const consent = askSetEngineConsentKey(setup, workerStatus);
  let engineRun!: Promise<void>;
  act(() => { engineRun = hook.result.current.startEngine(consent); });
  await waitFor(() => expect(proposeCalls).toBe(1));
  expect(hook.result.current.view.engineRunning).toBe(true);

  // User starts a new project set (held in thumbnail read) and clicks Stop.
  setPhotoCount(2);
  const thumbGate = gate();
  thumbs.hold = thumbGate.opened;
  let prep2!: Promise<void>;
  act(() => { prep2 = hook.result.current.startSetDraft(brighter(2), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));

  act(() => hook.result.current.stop());
  thumbs.hold = null;
  thumbGate.open();
  await act(() => prep2);

  // After Stop, releasing tab-1's in-flight worker call must NOT proceed to dispatch tab-2!
  proposeGate.open();
  await act(() => engineRun);
  expect(proposeCalls).toBe(1);
});

// ── 5. LOW: Worker ok:false on explicit "undo #2" targeting a skipped photo sends zero reply ──

it('UNDO-ROUNDTRIP (worker ok:false on "undo #2" targeting a skipped photo sends zero reply and hides Retry)', async () => {
  storage.composite = id => pixelsOf(id === 'tile-2' ? 90 : 200);
  setPhotoCount(2);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  await act(() => hook.result.current.handleFollowUp('make #2 warmer'));
  await act(() => hook.result.current.handleFollowUp('skip #2'));

  ops.failRender = v => v === 90;
  const undo = recorder();
  await act(async () => {
    await hook.result.current.handleFollowUp('undo #2', undo.accept);
  });

  expect(undo.sent).toEqual([COPY.replyNotUpdated([2])]);
});
