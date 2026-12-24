// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageSpendCallStatus, type GeneralImageSpendLedgerSnapshot, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { renderHookStrict } from './testing/renderStrict';
import { useAskSetController } from './useAskSetController';

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

// The set reads its spend record every half second while a call is out; here it need not take that long.
beforeEach(() => {
  const wait = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => wait(run, ms === 500 ? 5 : ms)) as typeof setTimeout);
});
afterEach(() => { cleanup(); generalImageSessionSetup.clear(); vi.restoreAllMocks(); });

const HOLD = GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall;
type Status = Extract<GeneralImageSpendCallStatus, 'held' | 'settled' | 'unconfirmed' | 'cleared'>;

/**
 * Open photos P0, P1… on a worker with a real little ledger. Each allowance keeps its own limit and calls, a call is held
 * until it is answered or closed, and an unconfirmed or cleared one blocks its allowance, as the worker's own ledger does.
 */
async function engineSet({ photos = 1, holds = 10 }: { photos?: number; holds?: number } = {}) {
  const docs = Array.from({ length: photos }, (_, index) => createBlankDocument(1, 1, `P${index}`));
  const tabs = docs.map((doc, index) => {
    useEditorStore.getState().setDocument(doc);
    return { ...createEmptyDocumentTab(`tab-${index}`), kind: 'document' as const, title: doc.name, session: useEditorStore.getState().captureDocumentSession() };
  });
  useEditorStore.getState().setDocument(docs[0]!);
  useDocumentTabsStore.setState({ activeTabId: 'tab-0', tabs });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  const status = {
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'model', providerReady: true,
    modelRouting: GENERAL_IMAGE_TEST_POLICY, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null,
  };
  const ledger = new Map<string, { limit: number; calls: { taskId: string; status: Status }[] }>();
  const sent: { assignmentId: string; limits: readonly number[] }[] = [];
  const captured: string[] = [];
  const engine = { reply: 'question' as 'lost' | 'hang' | 'question' | 'draft', ledgerReads: 'ready' as 'ready' | 'unreadable' | 'fails', captures: true };
  const snapshot = (id: string): GeneralImageSpendLedgerSnapshot | null => {
    const entry = ledger.get(id);
    if (!entry) return null;
    const sum = (kind: Status) => HOLD * entry.calls.filter(call => call.status === kind).length;
    const left = Math.max(0, entry.limit - HOLD * entry.calls.length + sum('cleared'));
    return { assignmentId: id, allowanceMicros: entry.limit, settledMicros: sum('settled'), heldMicros: sum('held'), unconfirmedMicros: sum('unconfirmed'),
      remainingMicros: left, remainingModelMicros: left, remainingImageMicros: 0, ...(sum('unconfirmed') || sum('cleared') ? { blocked: true as const } : {}),
      calls: entry.calls.map((call, index) => ({ reservationId: `${id}-${index}`, assignmentId: id, taskId: call.taskId, reservedMicros: HOLD, heldAt: index, status: call.status })) };
  };
  const propose = vi.fn(async (request: GeneralImageModelRequest, signal: AbortSignal) => {
    const id = request.assignmentId!;
    const entry = ledger.get(id) ?? { limit: request.assignmentTotalAllowanceMicros!, calls: [] };
    ledger.set(id, entry);
    if (snapshot(id)!.blocked) throw new GeneralImageModelTurnError('model-allowance-unconfirmed');
    sent.push({ assignmentId: id, limits: [request.assignmentModelAllowanceMicros!, request.assignmentTotalAllowanceMicros!, request.assignmentAllowanceMicros!] });
    const call = { taskId: request.taskId, status: 'held' as Status };
    entry.calls.push(call);
    if (engine.reply === 'lost') { call.status = 'unconfirmed'; throw new TypeError('network'); }
    if (engine.reply === 'hang') return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Stopped.', 'AbortError')), { once: true }));
    call.status = 'settled';
    if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
    if (engine.reply === 'draft') return generalImageTestTurn(request, { kind: 'layer-program-plan', intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }], queries: [],
      pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }], reframe: null, post: [], summary: 'Adjust.' });
    return generalImageTestTurn(request, { kind: 'question', question: 'Which beach?', options: [] });
  });
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (id: string | null) => {
      if (engine.ledgerReads === 'fails') throw new TypeError('network');
      const readable = engine.ledgerReads === 'ready';
      return { version: GENERAL_IMAGE_PROTOCOL, ledgerState: readable ? 'ready' as const : 'unreadable' as const, assignment: readable && id ? snapshot(id) : null, unconfirmed: [] };
    }),
    propose, experiment: vi.fn(async () => { throw new Error('unused'); }), imageEdit: vi.fn(async () => { throw new Error('unused'); }), cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setupFor = (maxModelCostMicros: number) => ({ pairingAddress: 'test', sharePreviews: true, maxModelCostMicros, pace: 'until-complete' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  /** The person confirms this limit in the engine's setup; gives the consent the set's send then carries. */
  const confirmLimit = (micros: number) => { generalImageSessionSetup.set(setupFor(micros)); return askSetEngineConsentKey(setupFor(micros), status); };
  const key = confirmLimit(holds * HOLD);
  generalImageConnection.paired(status);
  const actions = {
    applyAskSetFullSize: vi.fn(),
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument(docs[Number(id.slice(4))]!);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
    generalImage: { publish: vi.fn(), capture: vi.fn(async () => {
      if (!engine.captures) return null;
      const doc = useEditorStore.getState().document!;
      captured.push(doc.name);
      return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
        asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
    }) },
  } as unknown as CanvasActions;
  const { result } = renderHookStrict(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: photos })!));
  const tile = (index = 0) => result.current.view.tiles[index]!;
  const spend = () => result.current.view.engineSpend;
  return {
    engine, sent, captured, key, confirmLimit, tile, spend,
    unavailable: () => result.current.view.engineSpendUnavailable, started: () => result.current.view.engineStarted,
    send: (consent = key) => act(() => result.current.startEngine(consent)),
    /** The person's Continue on the allowance on screen, or on the one named. */
    goOn: (assignmentId = spend()!.assignmentId, leftMicros = Number.MAX_SAFE_INTEGER, consent = key) => act(() => result.current.startEngine(consent, undefined, { assignmentId, leftMicros })),
    tryAgain: (index = 0) => act(async () => { result.current.retryTile(tile(index).id); }),
    toggleSkip: (index: number) => act(async () => { result.current.toggleSkipTile(tile(index).id); }),
    press: () => result.current.enginePress(),
    correct: async (index: number, words: string) => {
      const ended: string[] = [];
      await act(async () => { ended.push(await result.current.correctEnginePhoto(tile(index).id, `${tile(index).engineResult!.words}\n${words}`)); });
      return ended[0];
    },
    /** Sends (or goes on), waits until this many calls went out in all, and presses Stop while the last ones are out. */
    sendAndStop: async (calls: number, press?: 'continue') => {
      engine.reply = 'hang';
      const from = press && { assignmentId: spend()!.assignmentId, leftMicros: Number.MAX_SAFE_INTEGER };
      act(() => { void result.current.startEngine(key, undefined, from); });
      await waitFor(() => expect(sent).toHaveLength(calls));
      await act(async () => { result.current.stop(); });
      engine.reply = 'question';
    },
    /** The worker closes every call it still holds. */
    close: (status: Status) => { for (const entry of ledger.values()) for (const call of entry.calls) if (call.status === 'held') call.status = status; },
  };
}

it('says why a blocked set sends nothing, and continues only on the press, on no more than what is left', async () => {
  const set = await engineSet();
  set.engine.reply = 'lost';
  await set.send();
  await waitFor(() => expect(set.tile().engineRetry).toBe(true));
  expect(set.sent).toHaveLength(1);
  const first = set.sent[0]!.assignmentId;
  set.engine.reply = 'question';

  // The ordinary send puts nothing on the blocked allowance and opens no other, and the set shows the block.
  await set.tryAgain();
  await set.send();
  expect(set.sent).toHaveLength(1);
  expect(set.spend()).toMatchObject({ assignmentId: first, blocked: true, unconfirmedMicros: HOLD, remainingMicros: 9 * HOLD, consentKey: set.key });

  // A press on another allowance, or without the current consent, opens nothing.
  await set.goOn('other');
  await set.goOn(first, 10 * HOLD, 'other-consent');
  expect(set.sent).toHaveLength(1);

  // The press asks for far too much; the new allowance is still only what the ledger says is left.
  await set.goOn(first);
  await waitFor(() => expect(set.sent).toHaveLength(2));
  expect(set.sent[1]!.assignmentId).not.toBe(first);
  expect(set.sent[1]!.limits).toEqual([9 * HOLD, 9 * HOLD, 0]);
  await waitFor(() => expect(set.spend()).toMatchObject({ assignmentId: set.sent[1]!.assignmentId, earlierMicros: HOLD }));
  expect(set.spend()!.blocked).toBeUndefined();
  // The same press again finds its allowance already continued.
  await set.goOn(first);
  expect(set.sent).toHaveLength(2);
});

it('a press stands only for the allowance it was given on; one given before there was any stands for the one its send opens', async () => {
  const set = await engineSet();
  const first = set.press();
  set.engine.reply = 'lost';
  await set.send();
  await waitFor(() => expect(set.spend()?.blocked).toBe(true));
  const before = set.press();
  expect([first(), before()]).toEqual([null, null]);
  // The person goes on with what is left, on another allowance.
  set.engine.reply = 'question';
  await set.tryAgain();
  await set.goOn();
  await waitFor(() => expect(set.sent).toHaveLength(2));
  expect([first(), before(), set.press()()]).toEqual([null, 'limit', null]);
});

it.each(['unconfirmed', 'cleared'] as const)('does not send a photo again by Continue when it was stopped in the middle of a call that ends %s', async end => {
  const set = await engineSet();
  await set.sendAndStop(1);
  set.close(end);
  await waitFor(() => expect(set.tile()).toMatchObject({ status: 'error', engineRetry: true }));
  await set.goOn();
  expect(set.sent).toHaveLength(1);
  // The person's own Try Again on that photo is the word that sends it once more.
  await set.tryAgain();
  await set.goOn();
  await waitFor(() => expect(set.sent[1]?.limits).toEqual([9 * HOLD, 9 * HOLD, 0]));
});

it('does not send a lost photo again by a Stop and a second Continue', async () => {
  const set = await engineSet({ photos: 6 });
  set.engine.reply = 'lost';
  await set.send();
  await waitFor(() => expect(set.tile().status).toBe('error'));
  // P0's reply is lost, the three beside it are refused unsent, and the other two wait.
  expect(set.captured).toEqual(['P0', 'P1', 'P2', 'P3']);
  // Only P0 may be paid for, and it says so beside its Try Again.
  await waitFor(() => expect(set.tile().note).toBe(COPY.noteEngineOutcomeUnknown));
  expect(set.tile(1)).toMatchObject({ status: 'error', engineRetry: true });
  expect(set.tile(1).note).not.toBe(COPY.noteEngineOutcomeUnknown);
  await set.sendAndStop(3, 'continue');
  expect(set.captured.slice(4)).toEqual(['P4', 'P5']);
  expect(set.tile()).toMatchObject({ status: 'error', engineRetry: true });
  set.close('unconfirmed');
  await waitFor(() => expect(set.spend()?.blocked).toBe(true));
  await set.goOn();
  await set.send();
  expect(set.captured).toHaveLength(6);
  expect(set.sent).toHaveLength(3);
});

it('remembers a photo stopped in the middle of a call, on whatever allowance it is sent next', async () => {
  const set = await engineSet({ photos: 5 });
  await set.sendAndStop(4);
  // Skipped before the worker closes its call, and included again once the set has gone on without it.
  await set.toggleSkip(0);
  set.close('unconfirmed');
  await waitFor(() => expect(set.tile(1).status).toBe('error'));
  await set.goOn();
  await waitFor(() => expect(set.sent).toHaveLength(5));
  expect(set.captured[4]).toBe('P4');
  await set.toggleSkip(0);
  await set.send();
  expect(set.captured).toHaveLength(5);
  expect(set.tile()).toMatchObject({ skipped: false, status: 'error', engineRetry: true });
});

it('checks a stopped photo’s own call at the send, when nothing else has read the record since', async () => {
  const set = await engineSet();
  await set.sendAndStop(1);
  set.engine.ledgerReads = 'fails';
  // A higher limit is a new allowance, whose own record says nothing of the call the worker still holds on the old one.
  const raised = set.confirmLimit(20 * HOLD);
  await set.send(raised);
  expect(set.sent).toHaveLength(1);
  set.engine.ledgerReads = 'ready';
  await set.send(raised);
  expect(set.sent).toHaveLength(1);
  expect(set.tile()).toMatchObject({ status: 'error', engineRetry: true });
});

it('sends a stopped photo again as before once its call is known to be settled', async () => {
  const set = await engineSet();
  await set.sendAndStop(1);
  set.close('settled');
  await set.send();
  await waitFor(() => expect(set.sent).toHaveLength(2));
});

it('leaves the photos waiting when what is left cannot cover one, so a higher limit still sends them', async () => {
  const set = await engineSet({ holds: 1.5 });
  set.engine.reply = 'lost';
  await set.send();
  set.engine.reply = 'question';
  await set.tryAgain();
  await set.send();
  await set.goOn();
  expect(set.sent).toHaveLength(1);
  expect(set.tile().status).toBe('needs-engine');
  expect(set.spend()).toMatchObject({ assignmentId: set.sent[0]!.assignmentId, blocked: true });
  await set.send(set.confirmLimit(3 * HOLD));
  await waitFor(() => expect(set.sent).toHaveLength(2));
});

it('leaves the photos a continued limit cannot cover waiting too, and offers the send again', async () => {
  const set = await engineSet({ photos: 4, holds: 2.5 });
  set.engine.reply = 'lost';
  await set.send();
  await waitFor(() => expect(set.tile(1).status).toBe('error'));
  set.engine.reply = 'question';
  // One and a half holds are left for the two photos still waiting.
  await set.goOn();
  expect(set.captured).toEqual(['P0', 'P1', 'P2']);
  expect(set.tile(3)).toMatchObject({ status: 'needs-engine', skipped: false });
  expect(set.started()).toBe(false);
  await set.send(set.confirmLimit(10 * HOLD));
  await waitFor(() => expect(set.captured[3]).toBe('P3'));
});

it('says so when the record cannot be read at the press, and puts the old limit back when no photo went out', async () => {
  const set = await engineSet();
  set.engine.reply = 'lost';
  await set.send();
  set.engine.reply = 'question';
  await set.tryAgain();
  await set.send();
  const first = set.spend()!.assignmentId;
  set.engine.ledgerReads = 'unreadable';
  await set.goOn();
  expect(set.sent).toHaveLength(1);
  expect(set.unavailable()).toBe(true);
  set.engine.ledgerReads = 'ready';
  set.engine.captures = false;
  await set.goOn();
  expect(set.spend()).toMatchObject({ assignmentId: first, blocked: true });
  set.engine.captures = true;
  await set.tryAgain();
  await set.goOn(first);
  await waitFor(() => expect(set.sent[1]?.limits).toEqual([9 * HOLD, 9 * HOLD, 0]));
});

it('a draft made on an allowance the set has gone on from stays, and takes no more corrections', async () => {
  const set = await engineSet({ photos: 2 });
  set.engine.reply = 'draft';
  await set.toggleSkip(1);
  await set.send();
  await waitFor(() => expect(set.tile().engineResult?.correctUntil).toEqual(expect.any(Number)));
  set.engine.reply = 'lost';
  await set.toggleSkip(1);
  await set.send();
  await waitFor(() => expect(set.tile(1).engineRetry).toBe(true));
  expect(set.tile().engineResult?.correctUntil).not.toBeNull();
  const calls = set.sent.length + 1;
  set.engine.reply = 'question';
  await set.tryAgain(1);
  await set.goOn();
  await waitFor(() => expect(set.sent).toHaveLength(calls));
  expect(set.sent[calls - 1]!.assignmentId).not.toBe(set.sent[0]!.assignmentId);
  expect(set.tile()).toMatchObject({ engineDraft: true, engineResult: { draft: 1, correctUntil: null } });
  // Its task belongs to the old allowance: a correction there would be charged outside what is left now.
  expect(await set.correct(0, 'the left edge is rough')).toBe('closed');
  expect(set.sent).toHaveLength(calls);
});
