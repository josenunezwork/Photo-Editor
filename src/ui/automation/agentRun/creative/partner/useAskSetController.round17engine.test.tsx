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

// Round 17 (orchestrator post-check r17, findings 1 and 2, spending). Finding 1: a task Stop kept idle on a paid
// question belongs to no Run any more, so the Run's catch, abort and finally never stop it, whether Stop, a new set's
// lifecycle moment or a cancelled new set ended the Run while it waited on the ledger for the next photo. Finding 2:
// the spend line follows every live task on the set's assignment, so a paid answer sent after Stop shows on it.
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

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
const wait = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });

type Hook = ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>;

const leftHeld: (() => void)[] = [];
afterEach(() => { for (const open of leftHeld.splice(0)) open(); thumbs.hold = null; });

const ledgerOf = (assignmentId: string, settledMicros: number) => ({
  version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, unconfirmed: [],
  assignment: {
    assignmentId, allowanceMicros: 0, modelAllowanceMicros: 1_000_000, totalAllowanceMicros: 1_000_000,
    heldMicros: 0, settledMicros, settledModelMicros: settledMicros, settledImageMicros: 0, unconfirmedMicros: 0,
    remainingMicros: 1_000_000 - settledMicros, remainingModelMicros: 1_000_000 - settledMicros, remainingImageMicros: 0, calls: [],
  },
});

/**
 * An engine set whose Run sends one photo at a time. Photo 1 asks a paid question; the Run then waits on the ledger for
 * photo 2 with its own signal, and that wait ends only when the signal aborts (as the real client's fetch does), or
 * with `ledgerFails` set, fails outright. Every propose is a paid call; the ledger reports 1_000 per propose.
 */
async function runWaitingOnLedger(options: { ledgerFails?: boolean } = {}) {
  const { first, second } = twoTabs();
  const paid = { propose: 0 };
  let runSignal = null as AbortSignal | null;
  const ledgerWaits = { count: 0 };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async (signal: AbortSignal) => { runSignal ??= signal; return status; }),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null, signal: AbortSignal) => {
      if (signal === runSignal && paid.propose >= 1) {
        ledgerWaits.count += 1;
        if (options.ledgerFails) throw new Error('ledger unreachable');
        await new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
      }
      return ledgerOf(assignmentId!, 1_000 * paid.propose);
    }),
    propose: vi.fn(async request => {
      paid.propose += 1;
      return generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] });
    }),
    imageEdit: vi.fn(async () => { throw new Error('not expected'); }),
    experiment: vi.fn(async () => { throw new Error('not expected'); }),
    cancel: vi.fn(async () => undefined),
  } as unknown as GeneralImageWorkerPort;
  transport.worker = worker;
  // One photo at a time: the allowance covers one routine call hold at a time (and room for one answer).
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 39_000, pace: 'until-accepted' as const,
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
  let run!: Promise<void>;
  act(() => { run = hook.result.current.startEngine(consent); });
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.engineQuestion?.text).toBe('Which color?'));
  await waitFor(() => expect(ledgerWaits.count).toBe(1));
  await settle();
  return { hook, consent, paid, run };
}

const rows = (hook: Hook) => hook.result.current.view.tiles.map(tile =>
  [tile.id, tile.status, tile.engineTaskOpen ?? false, tile.engineQuestion?.text ?? null]);

/** Answers photo 1's open question and waits for the paid call it makes. */
async function answerFirst(hook: Hook, paid: { propose: number }) {
  const before = paid.propose;
  const question = hook.result.current.view.tiles[0]!.engineQuestion;
  expect(question).toBeTruthy();
  await act(async () => { await hook.result.current.answerEngineQuestion('tab-1', question!, 'Blue'); });
  await waitFor(() => expect(paid.propose).toBe(before + 1));
  await settle();
}

it('r17 finding 1: Stop while the Run waits on the ledger for photo 2 keeps photo 1\'s paid question answerable; Run again sends only photo 2', async () => {
  const { hook, consent, paid, run } = await runWaitingOnLedger();
  expect(rows(hook)).toEqual([['tab-1', 'needs-engine', true, 'Which color?'], ['tab-2', 'needs-engine', false, null]]);
  act(() => hook.result.current.stop());
  await act(() => run);
  await settle();
  expect(rows(hook)).toEqual([['tab-1', 'needs-engine', true, 'Which color?'], ['tab-2', 'needs-engine', false, null]]);
  expect(paid.propose).toBe(1);
  await act(() => hook.result.current.startEngine(consent));
  await waitFor(() => expect(hook.result.current.view.tiles[1]!.engineQuestion?.text).toBe('Which color?'));
  expect(paid.propose).toBe(2);
  await answerFirst(hook, paid);
  expect(paid.propose).toBe(3);
});

it('r17 finding 1: a new set\'s lifecycle moment ends the Run on its ledger wait; cancelling the new set brings photo 1 back still answerable', async () => {
  const { hook, paid, run } = await runWaitingOnLedger();
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  const held = gate();
  leftHeld.push(held.open);
  thumbs.hold = held.opened;
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(brighter(), 'project', () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));
  await act(() => run);
  await settle();
  expect(rows(hook)[0]).toEqual(['tab-1', 'needs-engine', true, 'Which color?']);
  act(() => hook.result.current.stop());
  thumbs.hold = null;
  held.open();
  await act(() => preparation);
  await settle();
  expect(rows(hook)).toEqual([['tab-1', 'needs-engine', true, 'Which color?'], ['tab-2', 'needs-engine', false, null]]);
  expect(paid.propose).toBe(1);
  await answerFirst(hook, paid);
  expect(paid.propose).toBe(2);
});

it('r17 finding 1: a Run that fails on its ledger read keeps the question it already paid for, still answerable', async () => {
  const { hook, paid, run } = await runWaitingOnLedger({ ledgerFails: true });
  await act(() => run);
  await settle();
  expect(rows(hook)[0]).toEqual(['tab-1', 'needs-engine', true, 'Which color?']);
  expect(paid.propose).toBe(1);
  await answerFirst(hook, paid);
  expect(paid.propose).toBe(2);
});

it('r17 finding 2: a paid answer sent after Stop shows on the spend line', async () => {
  const { hook, paid } = await runWaitingOnLedger();
  await waitFor(() => expect(hook.result.current.view.engineSpend?.settledMicros).toBe(1_000));
  act(() => hook.result.current.stop());
  // The old poll's last tick sees a stopped Run and nothing held.
  await wait(1_200);
  await answerFirst(hook, paid);
  expect(paid.propose).toBe(2);
  await waitFor(() => expect(hook.result.current.view.engineSpend?.settledMicros).toBe(2_000), { timeout: 3_000 });
});
