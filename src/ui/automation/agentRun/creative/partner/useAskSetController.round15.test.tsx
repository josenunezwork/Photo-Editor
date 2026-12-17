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
import { useAskSetController } from './useAskSetController';

// Round 15 (orchestrator design call on agy Carbon review 2 of ea0917161bc5, findings 1 and 2): a new set or scope
// stops the old set's engine Run at its lifecycle moment, with the same abort Stop uses. Nothing of the old set's
// engine work waits for the new set: there is no hold to slip past. A new set then stopped leaves the old set with
// its engine photos waiting, on the same assignment and spend line, for the next Run.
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

const leftHeld: (() => void)[] = [];
afterEach(() => { for (const open of leftHeld.splice(0)) open(); thumbs.hold = null; });

/**
 * An engine set whose first two paid calls are held. Records every paid call, every capture (with the run's
 * signal) and every spend-ledger call (with its assignment and signal).
 */
async function heldEngineRun() {
  const { first, second } = twoTabs();
  const held = gate();
  leftHeld.push(held.open);
  const paid = { propose: 0, imageEdit: 0, experiment: 0 };
  const proposeSignals: AbortSignal[] = [];
  const runSignals = new Set<AbortSignal>();
  const ledgerCalls: { assignmentId: string | null; signal: AbortSignal }[] = [];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null, signal: AbortSignal) => {
      ledgerCalls.push({ assignmentId, signal });
      if (!assignmentId) throw new Error('Expected assignment');
      const assignment = {
        assignmentId, allowanceMicros: 0, modelAllowanceMicros: 1_000_000, totalAllowanceMicros: 1_000_000,
        heldMicros: 0, settledMicros: 1_000, settledModelMicros: 1_000, settledImageMicros: 0, unconfirmedMicros: 0,
        remainingMicros: 999_000, remainingModelMicros: 999_000, remainingImageMicros: 0, calls: [],
      };
      return { version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment, unconfirmed: [] };
    }),
    propose: vi.fn(async (request, signal) => {
      paid.propose += 1;
      proposeSignals.push(signal);
      if (paid.propose <= 2) await held.opened;
      return generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] });
    }),
    imageEdit: vi.fn(async () => { paid.imageEdit += 1; throw new Error('not expected'); }),
    experiment: vi.fn(async () => { paid.experiment += 1; throw new Error('not expected'); }),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-accepted' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  const captures = { count: 0 };
  const actions = tabActions(first, second, async () => {
    captures.count += 1;
    const doc = useEditorStore.getState().document!;
    return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
      asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
  });
  vi.mocked(actions.generalImage!.capture).mockImplementation(async (signal: AbortSignal) => {
    runSignals.add(signal);
    captures.count += 1;
    const doc = useEditorStore.getState().document!;
    return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
      asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } } as never;
  });
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(engineSet()));
  const consent = askSetEngineConsentKey(setup, status);
  let run!: Promise<unknown>;
  act(() => { run = hook.result.current.startEngine(consent); });
  await waitFor(() => expect(proposeSignals.length).toBe(2));
  expect(hook.result.current.view.engineRunning).toBe(true);
  /** The Run's own spend-ledger calls (its per-photo budget checks), not the spend line's display poll. */
  const runLedgerCalls = () => ledgerCalls.filter(call => runSignals.has(call.signal));
  const counts = () => ({ ...paid, captures: captures.count, runLedger: runLedgerCalls().length });
  return { hook, consent, release: held.open, run, proposeSignals, ledgerCalls, runLedgerCalls, counts };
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

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

it.each(['commit', 'stop'] as const)('r15: a new set stops the old set\'s engine Run at its lifecycle moment; no paid or ledger call follows (%s)', async end => {
  const { hook, release, run, proposeSignals, counts } = await heldEngineRun();
  const next = await pendingNewSet(hook);
  // The lifecycle moment itself ended the Run: the held paid calls are aborted before the new set's read finishes.
  expect(proposeSignals.map(signal => signal.aborted)).toEqual([true, true]);
  const atLifecycle = counts();
  release();
  await settle();
  expect(counts()).toEqual(atLifecycle);
  expect(hook.result.current.view.engineRunning).toBe(false);
  if (end === 'stop') act(() => hook.result.current.stop());
  next.release();
  await act(async () => { await Promise.all([run, next.preparation]); });
  await settle();
  expect(counts()).toEqual(atLifecycle);
  expect(atLifecycle).toMatchObject({ propose: 2, imageEdit: 0, experiment: 0 });
  expect(hook.result.current.view.tiles.map(tile => tile.id)).toEqual(end === 'commit' ? ['photo-1', 'photo-2'] : ['tab-1', 'tab-2']);
});

it('r15: a new set stopped before its tiles show leaves the old engine photos waiting; Run again uses the same assignment, each photo once', async () => {
  const { hook, consent, release, run, runLedgerCalls, ledgerCalls, counts } = await heldEngineRun();
  const assignment = runLedgerCalls()[0]!.assignmentId;
  expect(assignment).toBeTruthy();
  const next = await pendingNewSet(hook);
  act(() => hook.result.current.stop());
  release();
  next.release();
  await act(async () => { await Promise.all([run, next.preparation]); });
  await settle();
  const before = counts();
  // The old set is back with its engine photos waiting: the spend line still names the set's assignment.
  expect(hook.result.current.view.tiles.map(tile => [tile.id, tile.status, tile.skipped, tile.engineTaskOpen ?? false]))
    .toEqual([['tab-1', 'needs-engine', false, false], ['tab-2', 'needs-engine', false, false]]);
  expect(hook.result.current.view.engineRunning).toBe(false);

  await act(() => hook.result.current.startEngine(consent));
  await settle();
  // One more paid call per photo, no more: the stopped calls are not counted again, and nothing was sent twice.
  expect(counts()).toMatchObject({ propose: before.propose + 2, imageEdit: 0, experiment: 0, captures: before.captures + 2 });
  expect(new Set(ledgerCalls.map(call => call.assignmentId))).toEqual(new Set([assignment]));
  expect(hook.result.current.view.tiles.map(tile => tile.engineQuestion?.text ?? null)).toEqual(['Which color?', 'Which color?']);
});
