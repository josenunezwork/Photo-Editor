// @vitest-environment jsdom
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

// Round 13: agy Carbon review 2 of 2917b004a168 (Appendix A, kept as written), plus the orchestrator's engine test
// (a held engine call, then a new set: no paid call on the old set after the commit).

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

const thumbs = vi.hoisted(() => ({
  hold: null as Promise<void> | null,
  waiting: 0,
  holdUndo: null as Promise<void> | null,
  undoWaiting: 0,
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
      if (thumbs.holdUndo) {
        thumbs.undoWaiting += 1;
        await thumbs.holdUndo;
      }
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

const cutoutMock = vi.hoisted(() => ({
  warmHold: null as Promise<void> | null,
  warmWaiting: 0,
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => {
    if (cutoutMock.warmHold) {
      cutoutMock.warmWaiting += 1;
      await cutoutMock.warmHold;
    }
  },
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
  thumbs.hold = null;
  thumbs.waiting = 0;
  thumbs.holdUndo = null;
  thumbs.undoWaiting = 0;
  cutoutMock.warmHold = null;
  cutoutMock.warmWaiting = 0;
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

// ── 1A. HIGH (NO-DELETE / UNDO-ROUNDTRIP): In-flight Undo is NOT fenced by reviewRevisionRef += 1 ──

it('NO-DELETE / UNDO-ROUNDTRIP (in-flight Undo unfenced across startSetDraft & changeScope): starting a new set or changing scope while Undo is applying still overwrites stored project photo on disk and leaves rescoped tile stuck as kept', async () => {
  setPhotoCount(2);
  rememberProjectPhotoSelection('project', ['photo-1']);
  mockSaveWithVersions();
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(brighter(2), 'selection'));
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(useLibraryStore.getState().projects[0]!.documents[0]!.source).toEqual({
    kind: 'snapshot',
    tileDocumentId: 'kept-photo-1',
  });

  // User clicks Undo on photo-1; storage write is in flight.
  const undoGate = gate();
  thumbs.holdUndo = undoGate.opened;
  let undoing!: Promise<void>;
  act(() => { undoing = hook.result.current.undoTile('photo-1'); });
  await waitFor(() => expect(thumbs.undoWaiting).toBe(1));

  // User switches scope to 'project' (enabled in AskSetReviewSurface.tsx:694; changeScope skips refuseWhileBusy!).
  // runPreparation bumps reviewRevisionRef += 1 at :2025 claiming an in-flight Undo lands nothing, and preserves kept photo-1.
  // Round 15: changeScope goes through refuseWhileBusy, so the switch is refused while the Undo runs.
  act(() => hook.result.current.changeScope('project'));
  expect(hook.result.current.view.scope).toBe('selection');

  // Now the superseded Undo resumes: either changeScope had to be refused while busy, OR the superseded Undo had to
  // be fenced so stored data and the UI tile stay in agreement!
  thumbs.holdUndo = null;
  undoGate.open();
  await act(async () => { await undoing; });

  const storedSource = useLibraryStore.getState().projects[0]!.documents[0]!.source;
  const tileStatus = hook.result.current.view.tiles[0]!.status;
  // Stored data and the tile agree (round 15: the Undo was never interrupted, so it lands on both).
  expect({ storedTileId: storedSource.kind === 'snapshot' ? storedSource.tileDocumentId : null, kept: tileStatus === 'kept' }).toEqual({
    storedTileId: 'tile-1',
    kept: false,
  });
});

// ── 1B. HIGH (Permanent deadlock of surviving set): reviewRevisionRef += 1 before read wedges busyAction: 'keeping' on Stop ──

it('Lifecycle deadlock (Stop during newSetPending with Keep in flight): reviewRevisionRef += 1 prevents catch from clearing busyAction, permanently deadlocking the surviving set', async () => {
  setPhotoCount(2);
  mockSaveWithVersions();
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

  let keeping!: Promise<void>;
  act(() => { keeping = hook.result.current.keepTile('photo-1'); });
  await waitFor(() => expect(applyStarted).toBe(1));
  expect(hook.result.current.view.tiles[0]!.busyAction).toBe('keeping');

  // New set starts (bumping reviewRevisionRef += 1 at :2025) and is Stopped during its thumbnail read.
  const thumbGate = gate();
  thumbs.hold = thumbGate.opened;
  let nextSet!: Promise<void>;
  act(() => { nextSet = hook.result.current.startSetDraft(cooler(2)); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));

  act(() => hook.result.current.stop());
  thumbs.hold = null;
  thumbGate.open();
  await act(async () => { await nextSet; });

  // Old set is still on screen; now the fenced Keep finishes and settles.
  applyGate.open();
  await act(async () => { await keeping; });

  // Tile busyAction MUST clear so the surviving set on screen is not permanently deadlocked!
  expect(hook.result.current.view.tiles[0]!.busyAction).toBeNull();
  const msg = recorder();
  await act(async () => { await hook.result.current.handleFollowUp('make them all warmer', msg.accept); });
  expect(msg.accepted).toBe(1);
});

// ── 2. HIGH (SPEND-CAP): Removing reviewRevisionRef from startEngine witnessCurrent lets replaced engine run dispatch new paid calls during newSetPending ──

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

it('SPEND-CAP (startEngine witnessCurrent ignores newSetPending / reviewRevisionRef): starting a new set without Stop still lets the replaced engine run capture tab-2 and dispatch a new paid worker.propose call during the thumbnail read', async () => {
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
    maxModelCostMicros: modelHold, // concurrency === 1: tab-2 only starts after tab-1 finishes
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

  // User starts a brand-new set ("make every photo brighter") without pressing Stop; its thumbnail read is in flight.
  setPhotoCount(2);
  const thumbGate = gate();
  thumbs.hold = thumbGate.opened;
  let prep2!: Promise<void>;
  act(() => { prep2 = hook.result.current.startSetDraft(brighter(2), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));

  // Tab-1's in-flight call finishes while Set 2 is reading thumbnails: Set 1 is already being replaced (newSetPendingRef
  // is set) and MUST NOT capture tab-2 and fire a brand-new paid worker.propose call that tearDownReplacedSet discards!
  proposeGate.open();
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });

  thumbs.hold = null;
  thumbGate.open();
  await act(async () => { await Promise.all([prep2, engineRun]); });

  expect(proposeCalls).toBe(1);
});

it('r13 orchestrator: an engine call held when a new set starts, then the commit: no paid call and no capture on the old set after it', async () => {
  const { first, second } = twoTabs();
  const proposeGate = gate();
  const paid = { propose: 0, imageEdit: 0, experiment: 0 };
  const modelHold = workerStatus.modelRouting.routine.maxCostMicrosPerCall;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null) => ({
      version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, unconfirmed: [],
      assignment: { assignmentId: assignmentId ?? 'a1', allowanceMicros: 0, modelAllowanceMicros: modelHold, totalAllowanceMicros: modelHold,
        heldMicros: 0, settledMicros: 0, settledModelMicros: 0, settledImageMicros: 0, unconfirmedMicros: 0,
        remainingMicros: modelHold, remainingModelMicros: modelHold, remainingImageMicros: 0, calls: [] },
    })),
    propose: vi.fn(async req => {
      paid.propose += 1;
      if (paid.propose === 1) await proposeGate.opened;
      return generalImageTestTurn(req, { kind: 'question', question: 'Which color?', options: ['Blue'] });
    }),
    imageEdit: vi.fn(async () => { paid.imageEdit += 1; throw new Error('not expected'); }),
    experiment: vi.fn(async () => { paid.experiment += 1; throw new Error('not expected'); }),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: modelHold, pace: 'until-accepted' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);

  const actions = tabActions(first, second);
  const hook = renderHook(() => useAskSetController({ actions }));
  const engineReq = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
  await act(() => hook.result.current.startSetDraft(engineReq));
  let engineRun!: Promise<void>;
  act(() => { engineRun = hook.result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)); });
  await waitFor(() => expect(paid.propose).toBe(1));
  const captures = vi.mocked(actions.generalImage!.capture).mock.calls.length;

  // A new set starts while the old set's first engine call is held; the held call finishes during the new set's read.
  setPhotoCount(2);
  const thumbGate = gate();
  thumbs.hold = thumbGate.opened;
  let prep2!: Promise<void>;
  act(() => { prep2 = hook.result.current.startSetDraft(brighter(2), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));
  proposeGate.open();
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  // Held while pending: the old set's next photo is neither captured nor charged.
  expect([paid.propose, vi.mocked(actions.generalImage!.capture).mock.calls.length]).toEqual([1, captures]);

  // The commit: the new set's tiles show. The held work resumes into a moved fence and ends.
  thumbs.hold = null;
  thumbGate.open();
  await act(async () => { await Promise.all([prep2, engineRun]); });
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  expect(hook.result.current.view.tiles.map(tile => tile.id)).toEqual(['photo-1', 'photo-2']);
  expect(paid).toEqual({ propose: 1, imageEdit: 0, experiment: 0 });
  expect(vi.mocked(actions.generalImage!.capture).mock.calls.length).toBe(captures);
});

// ── 3. MEDIUM (NO-DELETE & Tone on Retry): Stop during renderSetTilePreview duplicates sample in collectedToneSamples ──

it('NO-DELETE / Tone on Retry (Stop during renderSetTilePreview double-counts sample in settleRetryTone): shifts frozen set median so 0-op median photo is falsely modified and overwritten by Keep All', async () => {
  const levels: Record<string, number> = { 'tile-1': 110, 'tile-2': 150, 'tile-3': 200 };
  const runControl = async () => {
    storage.calls.clear();
    setPhotoCount(3);
    storage.composite = id => opaqueOf(levels[id]!);
    const saved: string[] = [];
    vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (_projId, ref) => {
      saved.push(ref.id);
      return ref;
    });
    const actions = {
      applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
      withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
    } as unknown as CanvasActions;
    const hook = renderHook(() => useAskSetController({ actions }));
    await act(() => hook.result.current.startSetDraft(request('make all the photos match each other', 3)));
    const snapshot = hook.result.current.view.tiles.map(t => [t.status, t.checked, t.noChange, t.note, Number(t.brightnessScore.toFixed(4))]);
    await act(() => hook.result.current.keepAll());
    hook.unmount();
    vi.restoreAllMocks();
    return { snapshot, saved };
  };

  const control = await runControl();
  // In the never-failed control, photo-2 (150) IS the set median: 0 ops, unchecked, NOT overwritten by Keep All.
  expect(control.saved).toEqual(['photo-1', 'photo-3']);

  // Now Stop while photo-3 (200) is rendering its preview (AFTER line 1806 pushed photo-3 into collectedToneSamples!).
  storage.calls.clear();
  setPhotoCount(3);
  storage.composite = id => opaqueOf(levels[id]!);
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const render3Gate = gate();
  let renders = 0;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    renders += 1;
    if (renders === 3) await render3Gate.opened;
    return realRender(payload, signal);
  });
  const savedAfterRetry: string[] = [];
  vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (_projId, ref) => {
    savedAfterRetry.push(ref.id);
    return ref;
  });
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;
  const hook = renderHook(() => useAskSetController({ actions }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request('make all the photos match each other', 3)); });
  await waitFor(() => expect(renders).toBe(3));
  act(() => hook.result.current.stop());
  render3Gate.open();
  await act(() => prep);

  for (let i = 0; i < 3; i += 1) {
    act(() => { expect(hook.result.current.retryTile(`photo-${i + 1}`)).toBe(true); });
    await waitFor(() => expect(hook.result.current.view.tiles[i]!.status).toBe('ready'));
  }
  const retriedSnapshot = hook.result.current.view.tiles.map(t => [t.status, t.checked, t.noChange, t.note, Number(t.brightnessScore.toFixed(4))]);
  await act(() => hook.result.current.keepAll());

  // Unmodified median photo-2 (150, 0 ops in control) MUST NOT be overwritten on disk by Keep All!
  expect(savedAfterRetry).toEqual(['photo-1', 'photo-3']);
  expect(retriedSnapshot).toEqual(control.snapshot);
});

// ── 4. MEDIUM: settleRetryTone mutates unretried sibling tiles without clearing prepFailed or preserving user skip ──

it('settleRetryTone leaves internal.prepFailed true on an unretried scene-photo sibling, breaking engine Retry after Send to Engine', async () => {
  setPhotoCount(2);
  storage.composite = id => opaqueOf(id === 'tile-1' ? 120 : 180);
  const realAnalyze = askPreparationWorkerClient.analyzeSetTile.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementation(async (payload, signal) => {
    const res = await realAnalyze(payload, signal);
    if (!res) return null;
    // photo-2 (180) is a busy-backdrop scene photo (matteConfidence low, plainBackdrop false -> Send to Engine).
    if (payload.rgba[0] === 180) return { ...res, matteConfidence: 'low', plainBackdrop: false };
    return { ...res, matteConfidence: 'high', plainBackdrop: true };
  });

  // Hold cutout warm-up and press Stop so both tiles get markDraftNotUpdated (prepFailed = true).
  const warmGate = gate();
  cutoutMock.warmHold = warmGate.opened;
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
        settledMicros: 0,
        settledModelMicros: 0,
        settledImageMicros: 0,
        unconfirmedMicros: 0,
        remainingMicros: 1_000_000,
        remainingModelMicros: 1_000_000,
        remainingImageMicros: 0,
        calls: [],
      },
    })),
    propose: vi.fn(),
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

  const actions = {
    applyAskSetFullSize: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn(async (_s: unknown, cb: () => Promise<unknown>) => cb()),
    generalImage: {
      capture: vi.fn(async () => null), // fails engine capture so photo-2 gets engineFailed + engineRetry: true
      publish: vi.fn(),
    },
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request('put them on white and match the tones', 2)); });
  await waitFor(() => expect(cutoutMock.warmWaiting).toBe(1));
  act(() => hook.result.current.stop());
  cutoutMock.warmHold = null;
  warmGate.open();
  await act(() => prep);

  // User clicks Retry on photo-1: settleRetryTone measures photo-2 in 'measure' mode, turning photo-2 into a 'ready' scene-photo!
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.status).toBe('ready'));
  // Round 15: the settle pass is read only, so photo-2 keeps its own Retry; that Retry makes it the scene photo.
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  act(() => { expect(hook.result.current.retryTile('photo-2')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[1]!.subjectReview).toBe('scene-photo'));

  // User sends photo-2 to the engine, runs the engine (capture fails -> status: 'error', engineRetry: true), and clicks Retry!
  act(() => { expect(hook.result.current.sendTileToEngine('photo-2')).toBe(true); });
  await act(() => hook.result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)));
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', engineRetry: true });

  act(() => { expect(hook.result.current.retryTile('photo-2')).toBe(true); });
  // Retry on an engine-failed photo MUST re-queue it as 'needs-engine' (NOT run on-device retryPreparedTile back to scene-photo!).
  expect(hook.result.current.view.tiles[1]!.status).toBe('needs-engine');
});

// ── 5. DESIGN (UNDO-ROUNDTRIP, still incomplete Round 1 Finding 2): "undo that" live target derivation ──

it('UNDO-ROUNDTRIP (whole-set log entry exhausted by per-photo "undo #N" blocks "undo that" forever)', async () => {
  setPhotoCount(2);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  const baselineWarmth = hook.result.current.view.tiles[0]!.warmthScore;

  // #1 gets warmer; then whole set gets darker; then user undoes darker on #1 and #2 individually.
  await act(() => hook.result.current.handleFollowUp('make #1 warmer'));
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(baselineWarmth);
  await act(() => hook.result.current.handleFollowUp('make them all darker'));
  await act(() => hook.result.current.handleFollowUp('undo #1'));
  await act(() => hook.result.current.handleFollowUp('undo #2'));

  // Now 'make #1 warmer' is the newest words in effect on the set: "undo that" MUST undo 'make #1 warmer'!
  const undo = recorder();
  await act(() => hook.result.current.handleFollowUp('undo that', undo.accept));
  expect(undo.sent).not.toContain(COPY.replyNothingToUndo);
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBe(baselineWarmth);
});

it('UNDO-ROUNDTRIP (Keep #1 -> words on #2 -> undo words -> skip #2 -> "undo that" refuses to undo still-kept #1)', async () => {
  setPhotoCount(2);
  mockSaveWithVersions();
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));

  await act(() => hook.result.current.keepTile('photo-1'));
  await act(() => hook.result.current.handleFollowUp('make #2 warmer'));
  await act(() => hook.result.current.handleFollowUp('undo that')); // undoes #2 warmer
  await act(() => hook.result.current.handleFollowUp('skip #2'));

  // #1 is still kept and no words are live on the log: "undo that" must undo #1's Keep!
  const undoKeep = recorder();
  await act(() => hook.result.current.handleFollowUp('undo that', undoKeep.accept));
  expect(undoKeep.sent).not.toContain(COPY.replyNothingToUndo);
  expect(hook.result.current.view.tiles[0]!.status).toBe('ready');
});
