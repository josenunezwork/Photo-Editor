// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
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
import { useAskSetController } from './useAskSetController';

// Round 12 (orchestrator post-check r12, finding 1, and the Sonnet review): Stop ends every paid engine call in
// flight, whether or not a new set is pending; a skipped photo is never queued for the engine.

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


const ledger = () => vi.fn(async (assignmentId: string | null) => {
  if (!assignmentId) throw new Error('Expected assignment');
  const assignment = {
    assignmentId, allowanceMicros: 0, modelAllowanceMicros: 1_000_000, totalAllowanceMicros: 1_000_000,
    heldMicros: 0, settledMicros: 1_000, settledModelMicros: 1_000, settledImageMicros: 0, unconfirmedMicros: 0,
    remainingMicros: 999_000, remainingModelMicros: 999_000, remainingImageMicros: 0, calls: [],
  };
  return { version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment, unconfirmed: [] };
});

/**
 * An engine set whose paid calls are held: every propose records its signal and waits on `release`. Returns once the
 * run is dispatching (both photos' calls out, engineRunning true).
 */
/** Held calls a failed assertion left waiting: released after each test so they never leak into the next. */
const leftHeld: (() => void)[] = [];
afterEach(() => { for (const open of leftHeld.splice(0)) open(); thumbs.hold = null; });

async function heldEngineRun() {
  const { first, second } = twoTabs();
  const signals: AbortSignal[] = [];
  const held = gate();
  leftHeld.push(held.open);
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: ledger(),
    propose: vi.fn(async (request, signal) => {
      signals.push(signal);
      await held.opened;
      return generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] });
    }),
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-accepted' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  const actions = tabActions(first, second, async () => {
    const doc = useEditorStore.getState().document!;
    return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
      asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
  });
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(engineSet()));
  const consent = askSetEngineConsentKey(setup, status);
  let run!: Promise<unknown>;
  act(() => { run = hook.result.current.startEngine(consent); });
  await waitFor(() => expect(signals.length).toBe(2));
  expect(hook.result.current.view.engineRunning).toBe(true);
  return { hook, signals, release: held.open, run };
}

/** Starts a new project set whose thumbnail read is held (the new-set window); returns its preparation. */
async function pendingNewSet(hook: Hook) {
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  const held = gate();
  leftHeld.push(held.open);
  const waiting = thumbs.waiting;
  thumbs.hold = held.opened;
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(brighter(), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(waiting + 1));
  return { preparation, release: () => { thumbs.hold = null; held.open(); } };
}

const noQuestions = (hook: Hook) => hook.result.current.view.tiles.map(tile => tile.engineQuestion?.text ?? null);

it('r12 finding 1 (control): Stop aborts every held paid engine call', async () => {
  const { hook, signals, release, run } = await heldEngineRun();
  act(() => hook.result.current.stop());
  expect(signals.map(signal => signal.aborted)).toEqual([true, true]);
  release();
  await act(async () => { await run; });
  expect(hook.result.current.view.engineRunning).toBe(false);
  expect(noQuestions(hook)).toEqual([null, null]);
});

it('r12 finding 1: Stop while a new set is pending aborts the old set\'s held paid engine calls and cancels the new set', async () => {
  const { hook, signals, release, run } = await heldEngineRun();
  const next = await pendingNewSet(hook);
  act(() => hook.result.current.stop());
  expect(signals.map(signal => signal.aborted)).toEqual([true, true]);
  next.release();
  release();
  await act(async () => { await Promise.all([run, next.preparation]); });
  expect(hook.result.current.view.engineRunning).toBe(false);
  // The new set was cancelled: the old engine set is still on screen, and no paid turn landed after Stop.
  expect(hook.result.current.view.tiles.map(tile => tile.id)).toEqual(['tab-1', 'tab-2']);
  expect(noQuestions(hook)).toEqual([null, null]);
});

// Property: whatever happens around it (no new set, one, or a second during the first one's read; Stop before or
// after the paid calls leave), no engine call continues after Stop, and none lands on the set afterwards.
it.each([5, 17, 29, 43, 61, 79, 97, 113])('r12 property (seed %i): no engine call continues after Stop', async seed => {
  let a = seed;
  const rand = () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; };
  const { hook, signals, release, run } = await heldEngineRun();
  const preparations: { preparation: Promise<void>; release: () => void }[] = [];
  const newSets = Math.floor(rand() * 3);
  for (let i = 0; i < newSets; i += 1) preparations.push(await pendingNewSet(hook));
  act(() => hook.result.current.stop());
  expect(signals.every(signal => signal.aborted)).toBe(true);
  if (rand() < 0.5) act(() => hook.result.current.stop());
  for (const item of preparations) item.release();
  release();
  await act(async () => { await Promise.all([run, ...preparations.map(item => item.preparation)]); });
  expect(signals.every(signal => signal.aborted)).toBe(true);
  expect(hook.result.current.view.engineRunning).toBe(false);
  expect(noQuestions(hook)).toEqual([null, null]);
  expect(hook.result.current.view.tiles.map(tile => tile.id)).toEqual(['tab-1', 'tab-2']);
});

it('Sonnet review: Retry of a skipped engine-failed photo is refused and never un-skips it', async () => {
  const { first, second } = twoTabs();
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null), spendLedger: ledger(),
    propose: vi.fn(async request => generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] })),
    imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-accepted' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  const actions = tabActions(first, second, async () => {
    const doc = useEditorStore.getState().document!;
    if (doc === second) return null;
    return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
      asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
  });
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(engineSet()));
  await act(() => hook.result.current.startEngine(askSetEngineConsentKey(setup, status)));
  await waitFor(() => expect(hook.result.current.view.tiles[1]!.status).toBe('error'));
  act(() => hook.result.current.toggleSkipTile('tab-2'));
  const skipped = hook.result.current.view.tiles[1]!;
  expect(skipped.skipped).toBe(true);
  let accepted = true;
  act(() => { accepted = hook.result.current.retryTile('tab-2'); });
  expect(accepted).toBe(false);
  expect(hook.result.current.view.tiles[1]).toEqual(skipped);
  act(() => { accepted = hook.result.current.sendTileToEngine('tab-2'); });
  expect(accepted).toBe(false);
  expect(hook.result.current.view.tiles[1]).toEqual(skipped);
});
