// @vitest-environment jsdom
// The person moves to another project's photo while Ask's own work holds the editor (an engine source visit). The one
// scope watcher closes the set through `retire`, as main did (main's runtime half closed it on the same move): the
// engine send in flight is aborted and cancelled with the worker, which releases its hold, and the photo still
// waiting on its visit reads nothing and is never sent. Earlier closes (a review busy flip re-judging the controller's
// half) only ever reach this same `retire`.
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY } from './askSetReviewCopy';
import { renderHookStrict } from './testing/renderStrict';
import { useAskSetController } from './useAskSetController';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ warmSubjectCutoutRuntime: async () => undefined, computeSubjectCutout: async () => null }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));
const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

const project = (id: string): LibraryProject => ({
  id, name: id, createdAt: 1, updatedAt: 1,
  documents: [1, 2].map(i => ({ id: `${id}-${i}`, title: `${id} ${i}`, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `${id}-tile-${i}` } })),
});
const P = project('p');
const Q = project('q');
const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'model', providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
  generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
  imageService: null };

beforeEach(() => {
  useEditorStore.setState({ document: null, hubOpen: false, automationDocumentIsolationActive: false });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [P, Q], hubSection: 'projects', hubProjectId: P.id });
  useAgentWorkspaceStore.setState({ open: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0 });
  rememberProjectPhotoSelection(P.id, []);
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:preview'; } static revokeObjectURL() {} });
});
afterEach(() => { cleanup(); generalImageSessionSetup.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/**
 * A set on P's photos with each photo sent to the engine: the first send stays in flight until aborted, and the second
 * photo's source visit (Ask's own work holding the editor) waits until `releaseVisit`.
 */
async function startRunWithAVisitWaiting() {
  const sample = await askPreparationWorkerClient.analyzeSetTile({ tileId: 'sample', width: 20, height: 20, rgba: new Uint8Array(1600).fill(160) });
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({ ...sample!, plainBackdrop: false, matteConfidence: 'low' });
  const signals: AbortSignal[] = [];
  const visited: string[] = [];
  const worker = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async (_request, signal: AbortSignal) => {
      signals.push(signal);
      // In flight until aborted, as a real send is.
      return new Promise((_, reject) => { signal.addEventListener('abort', () => { reject(new DOMException('Aborted', 'AbortError')); }, { once: true }); });
    }),
    imageEdit: vi.fn(), experiment: vi.fn(),
    cancel: vi.fn(async (_taskId: string) => undefined),
  } as unknown as GeneralImageWorkerPort;
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-accepted' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  let releaseVisit!: () => void;
  const visitGate = new Promise<void>(resolve => { releaseVisit = resolve; });
  const docs = new Map(P.documents.map(ref => [ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '', createBlankDocument(1, 1, ref.title)]));
  const actions = {
    applyAskSetFullSize: vi.fn(),
    showToast: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn(async (source: { tileDocumentId: string }, visit: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
      visited.push(source.tileDocumentId);
      if (source.tileDocumentId === 'p-tile-2') await visitGate;
      const doc = docs.get(source.tileDocumentId)!;
      const editor = useEditorStore.getState();
      const prev = editor.document;
      editor.setDocument(doc);
      // The visit puts back what it found, unless the person showed another photo meanwhile.
      try { return await visit({ documentId: doc.id, assertActive: () => {} }); } finally { if (useEditorStore.getState().document === doc) editor.setDocument(prev); }
    }),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
      }),
      publish: vi.fn(),
    },
  } as unknown as CanvasActions;
  const hook = renderHookStrict(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(readAskSetRequest('put every product on white', { hasOpenDocument: false, availableSetCount: 2 })!));
  for (const tile of hook.result.current.view.tiles) act(() => { hook.result.current.sendTileToEngine(tile.id); });
  const consent = askSetEngineConsentKey(setup, status);
  let run!: Promise<void>;
  act(() => { run = hook.result.current.startEngine(consent); });
  await waitFor(() => expect(visited).toContain('p-tile-2'));
  await waitFor(() => expect(signals).toHaveLength(1));
  expect(hook.result.current.view.open).toBe(true);
  expect(worker.cancel).not.toHaveBeenCalled();
  return { hook, worker, signals, actions, releaseVisit, run };
}

it('a move to another project\'s photo during an engine source visit closes the set and cancels the send in flight', async () => {
  const { hook, worker, signals, actions, releaseVisit, run } = await startRunWithAVisitWaiting();
  const inFlight = vi.mocked(worker.propose).mock.calls[0]![0].taskId;
  const capturesBefore = vi.mocked(actions.generalImage!.capture).mock.calls.length;
  const qPhoto = createBlankDocument(1, 1, 'Q photo');
  rememberProjectDocumentLink(qPhoto.id, { projectId: Q.id, refId: 'q-1' });
  act(() => { useEditorStore.getState().setDocument(qPhoto); });
  // Closed on the move, by retire: nothing open, no words, no photos.
  expect(hook.result.current.view.open).toBe(false);
  expect(hook.result.current.view.intent).toBeNull();
  expect(hook.result.current.view.tiles).toEqual([]);
  expect(actions.showToast).toHaveBeenCalledWith(ASK_SET_REVIEW_COPY.retiredByMove('photo-of-other-project', 0, true), 'info');
  // The send in flight is aborted and cancelled with the worker (which releases its hold), once.
  expect(signals[0]!.aborted).toBe(true);
  expect(vi.mocked(worker.cancel).mock.calls).toEqual([[inFlight]]);
  await act(async () => { releaseVisit(); await run; await new Promise(settle => setTimeout(settle, 20)); });
  // The photo whose visit was still waiting reads nothing and is never sent.
  expect(vi.mocked(actions.generalImage!.capture).mock.calls).toHaveLength(capturesBefore);
  expect(worker.propose).toHaveBeenCalledTimes(1);
  expect(vi.mocked(worker.cancel).mock.calls).toEqual([[inFlight]]);
  expect(hook.result.current.view.open).toBe(false);
  // No hold is left behind: no hub lease, and the person stays on the photo they moved to.
  expect(useAgentWorkspaceStore.getState().hubAskTransientLeaseCount).toBe(0);
  expect(useEditorStore.getState().document).toBe(qPhoto);
});

it('a photo of no project shown during the visit keeps the set while the work holds the editor, and closes it when the work ends', async () => {
  const { hook, worker, signals, actions, releaseVisit, run } = await startRunWithAVisitWaiting();
  const inFlight = vi.mocked(worker.propose).mock.calls[0]![0].taskId;
  // The work may show a photo before its project link is written, so a photo of no project does not close the set yet.
  const loose = createBlankDocument(1, 1, 'Loose photo');
  act(() => { useEditorStore.getState().setDocument(loose); });
  expect(hook.result.current.view.open).toBe(true);
  expect(signals[0]!.aborted).toBe(false);
  expect(actions.showToast).not.toHaveBeenCalled();
  // The work lets go of the editor with the loose photo still shown: the set is judged again and closes then, not at
  // the next Keep, and the send still in flight is stopped through retire.
  await act(async () => { releaseVisit(); await new Promise(settle => setTimeout(settle, 20)); });
  expect(hook.result.current.view.open).toBe(false);
  expect(actions.showToast).toHaveBeenCalledWith(ASK_SET_REVIEW_COPY.retiredByMove('photo-of-no-project', 0, true), 'info');
  await act(async () => { await run; });
  expect(hook.result.current.view.tiles).toEqual([]);
  expect(signals[0]!.aborted).toBe(true);
  expect(vi.mocked(worker.cancel).mock.calls).toEqual([[inFlight]]);
  expect(worker.propose).toHaveBeenCalledTimes(1);
  expect(useEditorStore.getState().document).toBe(loose);
});
