// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

// Round 11 (orchestrator post-check, findings 1 and 4). A new set that is stopped or closed before its tiles show
// leaves the old set's one spend assignment and its spend line. Round 12: Stop means one thing, so the old set's
// engine calls stop as a plain Stop stops them (round12engine.test.tsx proves no paid call continues).

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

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
  };
});

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

const project: LibraryProject = {
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 2 }, (_, i) => ({ id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i + 1}` } })),
};

const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
  provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
  generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
  imageService: null };

beforeEach(() => {
  thumbs.hold = null;
  thumbs.waiting = 0;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:preview'; } static revokeObjectURL() {} });
});
afterEach(() => { cleanup(); generalImageSessionSetup.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

function twoTabs() {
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
  return { first, second };
}

function tabActions(first: unknown, second: unknown, capture: () => Promise<unknown>) {
  return { applyAskSetFullSize: vi.fn(), generalImage: { capture: vi.fn(capture), publish: vi.fn() },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument((id === 'tab-1' ? first : second) as never);
      useDocumentTabsStore.setState({ activeTabId: id });
    }) } as unknown as CanvasActions;
}

const engineSet = () => readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
const brighter = () => readAskSetRequest('make every photo brighter', { hasOpenDocument: false, availableSetCount: 2 })!;

type Hook = ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>;

/** A new project set whose thumbnail read is held, then Stop or close during that read. */
async function stoppedNewSet(hook: Hook, how: 'stop' | 'close') {
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  const held = gate();
  thumbs.hold = held.opened;
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(brighter(), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));
  act(() => (how === 'stop' ? hook.result.current.stop() : hook.result.current.close()));
  thumbs.hold = null;
  held.open();
  await act(() => preparation);
}

it('round 11 finding 1: Stop during a new set\'s read keeps the old set\'s spend line and its one assignment', async () => {
  const { first, second } = twoTabs();
  const assignments: string[] = [];
  const spendLedger = vi.fn(async (assignmentId: string) => {
    if (!assignments.includes(assignmentId)) assignments.push(assignmentId);
    const spent = assignments[0] === assignmentId;
    return { version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, unconfirmed: [],
      assignment: spent ? { assignmentId, blocked: false, heldMicros: 0, unconfirmedMicros: 0, settledMicros: 1_000_000,
        remainingMicros: 0, remainingModelMicros: 0, remainingImageMicros: 0 } : null };
  });
  transport.worker = { status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger, propose: vi.fn(), cancel: vi.fn(async () => undefined) } as unknown as GeneralImageWorkerPort;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-complete' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  const capture = vi.fn(async () => null);
  const actions = tabActions(first, second, capture);
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(engineSet()));
  const consent = askSetEngineConsentKey(setup, status);
  await act(() => hook.result.current.startEngine(consent));
  await waitFor(() => expect(hook.result.current.view.engineSpend).toBeTruthy());

  await stoppedNewSet(hook, 'stop');
  expect(hook.result.current.view.tiles.map(tile => tile.id)).toEqual(['tab-1', 'tab-2']);
  expect(hook.result.current.view.engineSpend).toBeTruthy();
  act(() => { hook.result.current.retryTile('tab-1'); });
  await act(() => hook.result.current.startEngine(consent));
  expect(assignments).toHaveLength(1);
  expect(capture).not.toHaveBeenCalled();
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', note: COPY.engineAllowanceExhausted });
});

/** Builds the finding-4 engine set: tab-1 asks a question, tab-2 failed its capture and is queued again by Retry. */
async function engineSetWithOpenQuestion() {
  const { first, second } = twoTabs();
  const assignmentIds: string[] = [];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null) => {
      if (!assignmentId) throw new Error('Expected assignment');
      if (!assignmentIds.includes(assignmentId)) assignmentIds.push(assignmentId);
      const assignment = {
        assignmentId, allowanceMicros: 0, modelAllowanceMicros: 1_000_000, totalAllowanceMicros: 1_000_000,
        heldMicros: 0, settledMicros: 1_000, settledModelMicros: 1_000, settledImageMicros: 0, unconfirmedMicros: 0,
        remainingMicros: 999_000, remainingModelMicros: 999_000, remainingImageMicros: 0, calls: [],
      };
      return { version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment, unconfirmed: [] };
    }),
    propose: vi.fn(async request => generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] })),
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-accepted' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  let secondReadable = false;
  const actions = tabActions(first, second, async () => {
    const doc = useEditorStore.getState().document!;
    if (doc === second && !secondReadable) return null;
    return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
      asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
  });
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(engineSet()));
  const consent = askSetEngineConsentKey(setup, status);
  await act(() => hook.result.current.startEngine(consent));
  await waitFor(() => expect(hook.result.current.view.engineSpend).toBeTruthy());
  expect(hook.result.current.view.tiles[0]?.engineQuestion?.text).toBe('Which color?');
  act(() => { expect(hook.result.current.retryTile('tab-2')).toBe(true); });
  return { hook, worker, assignmentIds, consent, readable: () => { secondReadable = true; } };
}

/** What a person sees of the engine set: each photo's status, note and open question, and the spend line. */
const engineView = (hook: Hook) => ({
  tiles: hook.result.current.view.tiles.map(tile => [tile.id, tile.status, tile.note, tile.engineQuestion?.text ?? null, tile.skipped]),
  spend: Boolean(hook.result.current.view.engineSpend),
  running: hook.result.current.view.engineRunning,
});

/** Round 12: Stop means one thing; the control is the same engine set after a plain Stop (no new set pending). */
async function plainStopView() {
  const set = await engineSetWithOpenQuestion();
  act(() => set.hook.result.current.stop());
  const view = engineView(set.hook);
  set.hook.unmount();
  generalImageSessionSetup.clear();
  return view;
}

/**
 * The old set after Stop during a new set's read: exactly as a plain Stop leaves it (round 12: Stop's meaning does
 * not depend on a pending new set), with its spend line and its one assignment kept for the next run.
 */
async function expectOldEngineSetAsPlainStop(set: Awaited<ReturnType<typeof engineSetWithOpenQuestion>>, control: ReturnType<typeof engineView>) {
  const { hook, worker, assignmentIds, consent } = set;
  expect(engineView(hook)).toEqual(control);
  expect(control.spend).toBe(true);
  set.readable();
  await act(() => hook.result.current.startEngine(consent));
  const proposed = vi.mocked(worker.propose).mock.calls.map(([req]) => req.assignmentId);
  expect(new Set([...assignmentIds, ...proposed]).size).toBe(1);
  act(() => hook.result.current.stop());
}

it('round 11 finding 4 (round 12 Stop): Stop during a new set\'s read leaves the old engine set as a plain Stop does, its assignment kept', async () => {
  const control = await plainStopView();
  const set = await engineSetWithOpenQuestion();
  await stoppedNewSet(set.hook, 'stop');
  await expectOldEngineSetAsPlainStop(set, control);
});

// Property invariant: whatever sequence of new sets is stopped before its tiles show (one, several in a row, or a
// second new set started during the first one's read), the old set is left as a plain Stop leaves it.
it.each([11, 23, 37, 41, 53, 67])('round 11 property (seed %i): every stopped new set leaves the old engine set as a plain Stop does', async seed => {
  let a = seed;
  const rand = () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; };
  const control = await plainStopView();
  const set = await engineSetWithOpenQuestion();
  const { hook } = set;
  const events = 1 + Math.floor(rand() * 3);
  for (let i = 0; i < events; i += 1) {
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    const held = gate();
    const waiting = thumbs.waiting;
    thumbs.hold = held.opened;
    const preparations: Promise<void>[] = [];
    act(() => { preparations.push(hook.result.current.startSetDraft(brighter(), 'project', () => undefined)); });
    await waitFor(() => expect(thumbs.waiting).toBe(waiting + 1));
    if (rand() < 0.5) {
      act(() => { preparations.push(hook.result.current.startSetDraft(brighter(), 'project', () => undefined)); });
      await waitFor(() => expect(thumbs.waiting).toBe(waiting + 2));
    }
    act(() => hook.result.current.stop());
    thumbs.hold = null;
    held.open();
    await act(async () => { await Promise.all(preparations); });
    expect(engineView(hook)).toEqual(control);
  }
  await expectOldEngineSetAsPlainStop(set, control);
});
