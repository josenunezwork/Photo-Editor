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
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

// Round 16 (orchestrator ruling 1 on Sonnet review 2 finding 2, spending): no double charge. A new set or Stop stops
// only engine calls in flight. A photo whose task is idle on a question the person paid for keeps its task, its
// controller and its question; a cancelled new set brings it back still answerable, so nothing is proposed or
// captured again.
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
 * An engine set run until both photos ask a question (no paid call is held). Records every paid call and capture.
 */
async function questionedEngineRun() {
  const { first, second } = twoTabs();
  const paid = { propose: 0, imageEdit: 0, experiment: 0 };
  const proposeSignals: AbortSignal[] = [];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null) => {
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
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(engineSet()));
  const consent = askSetEngineConsentKey(setup, status);
  await act(() => hook.result.current.startEngine(consent));
  await waitFor(() => expect(hook.result.current.view.tiles.map(tile => tile.engineQuestion?.text ?? null)).toEqual(['Which color?', 'Which color?']));
  await settle();
  const counts = () => ({ ...paid, captures: captures.count });
  return { hook, consent, proposeSignals, counts };
}

/** Answers photo 1's open question and waits for the engine's next turn. */
async function answerFirst(hook: Hook, counts: () => { propose: number }) {
  const before = counts().propose;
  const question = hook.result.current.view.tiles[0]!.engineQuestion;
  expect(question).toBeTruthy();
  await act(async () => { await hook.result.current.answerEngineQuestion('tab-1', question!, 'Blue'); });
  await waitFor(() => expect(counts().propose).toBe(before + 1));
  await settle();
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

it('r16: a new set cancelled before its tiles show leaves the paid questions answerable; answering costs what it costs without the detour', async () => {
  // Control: run until both photos ask, then answer photo 1.
  const control = await questionedEngineRun();
  await answerFirst(control.hook, control.counts);
  const want = control.counts();
  control.hook.unmount();
  leftHeld.splice(0).forEach(open => open());

  const { hook, consent, proposeSignals, counts } = await questionedEngineRun();
  const asked = counts();
  const next = await pendingNewSet(hook);
  // The idle tasks were not stopped: nothing in flight, so nothing was aborted.
  expect(proposeSignals.map(signal => signal.aborted)).toEqual([false, false]);
  act(() => hook.result.current.stop());
  next.release();
  await act(() => next.preparation);
  await settle();
  expect(hook.result.current.view.tiles.map(tile => [tile.id, tile.status, tile.engineTaskOpen ?? false, tile.engineQuestion?.text ?? null]))
    .toEqual([['tab-1', 'needs-engine', true, 'Which color?'], ['tab-2', 'needs-engine', true, 'Which color?']]);
  // Run again sends nothing: both photos still have their task.
  await act(() => hook.result.current.startEngine(consent));
  await settle();
  expect(counts()).toEqual(asked);
  await answerFirst(hook, counts);
  expect(counts()).toEqual(want);
});

it('r16: Stop keeps an idle paid question and its task; an answer after Stop is one more paid call, no capture', async () => {
  const { hook, consent, counts } = await questionedEngineRun();
  const asked = counts();
  act(() => hook.result.current.stop());
  await settle();
  expect(hook.result.current.view.tiles.map(tile => [tile.status, tile.engineTaskOpen ?? false, tile.engineQuestion?.text ?? null]))
    .toEqual([['needs-engine', true, 'Which color?'], ['needs-engine', true, 'Which color?']]);
  await act(() => hook.result.current.startEngine(consent));
  await settle();
  expect(counts()).toEqual(asked);
  await answerFirst(hook, counts);
  expect(counts()).toEqual({ ...asked, propose: asked.propose + 1 });
});

it('handles skip, include, keep all and adjustment follow-ups on an engine-only set without replacing it', async () => {
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  const replies: Array<{ text: string; drafted: boolean }> = [];
  const hook = renderHook(() => useAskSetController({
    actions: null,
    onReply: (text, drafted) => { replies.push({ text, drafted }); },
  }));
  const compiled = readAskSetRequest('remove the price tag', { hasOpenDocument: false, availableSetCount: 2 })!;
  expect(compiled.engineStepWords).toBe('remove the price tag');
  await act(() => hook.result.current.startSetDraft(compiled, 'project'));
  expect(hook.result.current.view.tiles.map(tile => [tile.ordinal, tile.status, tile.skipped]))
    .toEqual([[1, 'needs-engine', false], [2, 'needs-engine', false]]);

  replies.length = 0;
  let handled = false;
  await act(async () => {
    handled = await hook.result.current.handleFollowUp('skip #2', () => (text, drafted) => { replies.push({ text, drafted }); });
  });
  expect(handled).toBe(true);
  expect(hook.result.current.view.intent?.engineStepWords).toBe('remove the price tag');
  expect(hook.result.current.view.tiles.map(tile => [tile.ordinal, tile.skipped])).toEqual([[1, false], [2, true]]);
  expect(replies.at(-1)).toEqual({ text: COPY.replySkippedTiles([2]), drafted: true });

  await act(async () => {
    handled = await hook.result.current.handleFollowUp('include #2', () => (text, drafted) => { replies.push({ text, drafted }); });
  });
  expect(handled).toBe(true);
  expect(hook.result.current.view.tiles.map(tile => [tile.ordinal, tile.skipped])).toEqual([[1, false], [2, false]]);
  expect(replies.at(-1)).toEqual({ text: COPY.replyRequeuedTiles([2]), drafted: true });

  await act(async () => {
    handled = await hook.result.current.handleFollowUp('keep all', () => (text, drafted) => { replies.push({ text, drafted }); });
  });
  expect(handled).toBe(true);
  expect(replies.at(-1)).toEqual({ text: COPY.replyKeepUnavailable, drafted: false });

  await act(async () => {
    handled = await hook.result.current.handleFollowUp('make #2 warmer', () => (text, drafted) => { replies.push({ text, drafted }); });
  });
  expect(handled).toBe(true);
  expect(hook.result.current.view.intent?.engineStepWords).toBe('remove the price tag');
  expect(replies.at(-1)).toEqual({ text: COPY.replyEngineSetAdjustUnavailable, drafted: false });

  await act(async () => {
    handled = await hook.result.current.handleFollowUp('a bit less', () => (text, drafted) => { replies.push({ text, drafted }); });
  });
  expect(handled).toBe(true);
  expect(hook.result.current.view.intent?.engineStepWords).toBe('remove the price tag');
  expect(replies.at(-1)).toEqual({ text: COPY.replyEngineSetAdjustUnavailable, drafted: false });

  await act(async () => {
    handled = await hook.result.current.handleFollowUp('actually, a bit less, thanks', () => (text, drafted) => { replies.push({ text, drafted }); });
  });
  expect(handled).toBe(true);
  expect(hook.result.current.view.intent?.engineStepWords).toBe('remove the price tag');
  expect(replies.at(-1)).toEqual({ text: COPY.replyEngineSetAdjustUnavailable, drafted: false });

  await act(async () => {
    handled = await hook.result.current.handleFollowUp('undo #2', () => (text, drafted) => { replies.push({ text, drafted }); });
  });
  expect(handled).toBe(true);
  expect(hook.result.current.view.tiles.map(tile => [tile.ordinal, tile.skipped])).toEqual([[1, false], [2, true]]);
  expect(replies.at(-1)).toEqual({ text: COPY.replyUndoneTiles([2]), drafted: true });

  await act(async () => {
    handled = await hook.result.current.handleFollowUp('include #2', () => (text, drafted) => { replies.push({ text, drafted }); });
  });
  expect(handled).toBe(true);
  expect(hook.result.current.view.tiles.map(tile => [tile.ordinal, tile.skipped])).toEqual([[1, false], [2, false]]);
  expect(replies.at(-1)).toEqual({ text: COPY.replyRequeuedTiles([2]), drafted: true });
});
