// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageSpendLedgerSnapshot, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import * as pixels from '@/lib/automation/generalImage/pixels';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { useAskSetController } from './useAskSetController';

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

afterEach(() => { cleanup(); generalImageSessionSetup.clear(); vi.restoreAllMocks(); });

it('refuses to mark an engine draft keepable on a mismatched preview URL and stores the exact presented candidate bytes on Keep', async () => {
  const photo = createBlankDocument(1, 1, 'Solo');
  useEditorStore.getState().setDocument(photo);
  const session = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [{ ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Solo', session }],
  });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });

  const status = {
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
    provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
    modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null,
  };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' })
      : generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
          queries: [],
          pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
          reframe: null, post: [], summary: 'Adjust.',
        })),
    experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' }, report: { summary: 'Changed.', measurements: {} } })),
    imageEdit: vi.fn(async () => ({ pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' }, summary: 'Changed.', measurements: {}, chargedMicros: 0, costStatus: 'actual' as const })),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = {
    pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const, allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  const presentedBytes: string[] = [];
  const encodePreview = pixels.createGeneralImagePreview;
  vi.spyOn(pixels, 'createGeneralImagePreview').mockImplementation(async (image, id, role) => {
    if (role === 'candidate') presentedBytes.push(image.rgbaBase64);
    return encodePreview(image, id, role);
  });
  const publish = vi.fn(async ({ binding }: { binding: { documentId: string; revision: number; generation: number }; pixels?: { rgbaBase64?: string } }) => {
    const before = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Keep', before, { ...before, name: 'Kept' });
    return { status: 'published' as const, historyEntryId: 'keep', layerId: 'layer', form: 'replacement' as const, binding, sourceKey: null };
  });
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish,
    },
    switchDocumentTab: vi.fn(async () => undefined),
  } as unknown as CanvasActions;

  const intent = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 1 })!;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
  await act(() => result.current.startEngine(askSetEngineConsentKey(setup, status)));
  await waitFor(() => expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy());

  const tile = result.current.view.tiles[0]!;
  expect(presentedBytes).toHaveLength(1);
  // 1. Mismatched preview URL with matching candidateId must not mark the draft ready or allow Keep.
  await act(() => result.current.markEnginePreviewPresented(tile.id, 'blob:different-preview', tile.enginePreviewCandidateId!));
  expect(result.current.view.tiles[0]?.status).toBe('needs-engine');
  await act(() => result.current.keepTile(tile.id));
  expect(publish).not.toHaveBeenCalled();

  // 2. Exact URL + candidateId marks the draft ready, and Keep publishes the exact bytes that were presented.
  await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
  expect(result.current.view.tiles[0]?.status).toBe('ready');
  await act(() => result.current.keepTile(tile.id));
  expect(publish).toHaveBeenCalledOnce();
  expect(publish.mock.calls[0]?.[0]?.pixels?.rgbaBase64).toBe(presentedBytes[0]);
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});

/**
 * One open photo on a worker with a real little ledger: each assignment keeps its own limits and calls, and a call the
 * test loses stays unconfirmed and blocks its assignment, as the worker's own ledger does.
 */
async function blockedSet(lose: (signal: AbortSignal) => Promise<never>) {
  const photo = createBlankDocument(1, 1, 'Solo');
  useEditorStore.getState().setDocument(photo);
  useDocumentTabsStore.setState({ activeTabId: 'tab-1',
    tabs: [{ ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Solo', session: useEditorStore.getState().captureDocumentSession() }] });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  const status = {
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'model', providerReady: true,
    modelRouting: GENERAL_IMAGE_TEST_POLICY, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null,
  };
  const HOLD = GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall;
  const LIMIT = 10 * HOLD;
  const sent: { assignmentId: string; taskId: string; limits: readonly number[] }[] = [];
  const ledger = new Map<string, { limit: number; calls: { taskId: string; status: 'settled' | 'unconfirmed'; micros: number }[] }>();
  let losing = true;
  const snapshot = (id: string): GeneralImageSpendLedgerSnapshot | null => {
    const entry = ledger.get(id);
    if (!entry) return null;
    const sum = (kind: string) => entry.calls.filter(call => call.status === kind).reduce((total, call) => total + call.micros, 0);
    const left = Math.max(0, entry.limit - sum('settled') - sum('unconfirmed'));
    return { assignmentId: id, allowanceMicros: entry.limit, settledMicros: sum('settled'), heldMicros: 0, unconfirmedMicros: sum('unconfirmed'),
      remainingMicros: left, remainingModelMicros: left, remainingImageMicros: 0, ...(sum('unconfirmed') ? { blocked: true as const } : {}),
      calls: entry.calls.map((call, index) => ({ reservationId: `call-${index}`, assignmentId: id, taskId: call.taskId, reservedMicros: call.micros, heldAt: index, status: call.status })) };
  };
  const propose = vi.fn(async (request: GeneralImageModelRequest, signal: AbortSignal) => {
    const id = request.assignmentId!;
    const entry = ledger.get(id) ?? { limit: request.assignmentTotalAllowanceMicros!, calls: [] };
    ledger.set(id, entry);
    if (snapshot(id)!.blocked) throw new GeneralImageModelTurnError('model-allowance-unconfirmed');
    sent.push({ assignmentId: id, taskId: request.taskId, limits: [request.assignmentModelAllowanceMicros!, request.assignmentTotalAllowanceMicros!, request.assignmentAllowanceMicros!] });
    const call = { taskId: request.taskId, status: 'settled' as 'settled' | 'unconfirmed', micros: HOLD };
    entry.calls.push(call);
    if (losing) { call.status = 'unconfirmed'; return lose(signal); }
    return generalImageTestTurn(request, { kind: 'question', question: 'Which beach?', options: [] });
  });
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (id: string | null) => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: id ? snapshot(id) : null, unconfirmed: [] })),
    propose, experiment: vi.fn(async () => { throw new Error('unused'); }), imageEdit: vi.fn(async () => { throw new Error('unused'); }), cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: LIMIT, pace: 'until-complete' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  const actions = {
    applyAskSetFullSize: vi.fn(), switchDocumentTab: vi.fn(async () => undefined),
    generalImage: { publish: vi.fn(), capture: vi.fn(async () => {
      const doc = useEditorStore.getState().document!;
      return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
        asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
    }) },
  } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 1 })!));
  const key = askSetEngineConsentKey(setup, status);
  return { result, key, sent, HOLD, LIMIT, answerFromNow: () => { losing = false; }, tile: () => result.current.view.tiles[0]!, spend: () => result.current.view.engineSpend };
}

it('says why a blocked set sends nothing, and continues only on the press, on no more than what is left', async () => {
  const set = await blockedSet(async () => { throw new TypeError('network'); });
  await act(() => set.result.current.startEngine(set.key));
  await waitFor(() => expect(set.tile().engineRetry).toBe(true));
  expect(set.sent).toHaveLength(1);
  const first = set.sent[0]!.assignmentId;
  set.answerFromNow();

  // The ordinary send puts nothing on the blocked allowance and opens no other, and the set shows the block.
  await act(async () => { set.result.current.retryTile(set.tile().id); });
  await act(() => set.result.current.startEngine(set.key));
  expect(set.sent).toHaveLength(1);
  expect(set.spend()).toMatchObject({ assignmentId: first, blocked: true, unconfirmedMicros: set.HOLD, remainingMicros: 9 * set.HOLD, consentKey: set.key });

  // A press on another allowance, or without the current consent, opens nothing.
  await act(() => set.result.current.startEngine(set.key, undefined, { assignmentId: 'other', leftMicros: set.LIMIT }));
  await act(() => set.result.current.startEngine('other-consent', undefined, { assignmentId: first, leftMicros: set.LIMIT }));
  expect(set.sent).toHaveLength(1);

  // The press asks for far too much; the new allowance is still only what the ledger says is left.
  await act(() => set.result.current.startEngine(set.key, undefined, { assignmentId: first, leftMicros: 100 * set.LIMIT }));
  await waitFor(() => expect(set.sent).toHaveLength(2));
  expect(set.sent[1]!.assignmentId).not.toBe(first);
  expect(set.sent[1]!.limits).toEqual([9 * set.HOLD, 9 * set.HOLD, 0]);
  await waitFor(() => expect(set.spend()).toMatchObject({ assignmentId: set.sent[1]!.assignmentId, earlierMicros: set.HOLD }));
  expect(set.spend()!.blocked).toBeUndefined();
  // The same press again finds its allowance already continued.
  await act(() => set.result.current.startEngine(set.key, undefined, { assignmentId: first, leftMicros: set.LIMIT }));
  expect(set.sent).toHaveLength(2);
});

it('does not send a photo again by Continue when it was stopped in the middle of a call that may be charged', async () => {
  const set = await blockedSet(signal => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Stopped.', 'AbortError')), { once: true })));
  act(() => { void set.result.current.startEngine(set.key); });
  await waitFor(() => expect(set.sent).toHaveLength(1));
  await act(async () => { set.result.current.stop(); });
  await waitFor(() => expect(set.tile()).toMatchObject({ status: 'error', engineRetry: true }));
  set.answerFromNow();
  await act(() => set.result.current.startEngine(set.key, undefined, { assignmentId: set.sent[0]!.assignmentId, leftMicros: 9 * set.HOLD }));
  expect(set.sent).toHaveLength(1);
  // The person's own Try Again on that photo is the word that sends it once more.
  await act(async () => { set.result.current.retryTile(set.tile().id); });
  await act(() => set.result.current.startEngine(set.key, undefined, { assignmentId: set.sent[0]!.assignmentId, leftMicros: 9 * set.HOLD }));
  await waitFor(() => expect(set.sent).toHaveLength(2));
});
