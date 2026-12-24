// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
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

  // 3. Kept, it takes no correction and nothing queues it to be made again.
  const asked = vi.mocked(worker.propose).mock.calls.length;
  const answers: unknown[] = [];
  await act(async () => {
    // Words its open task would take, were the photo not kept.
    const more = `${tile.engineResult!.words}\nthe left edge is rough`;
    answers.push(await result.current.correctEnginePhoto(tile.id, more), result.current.requeueEngineTile(tile.id, 'another beach'));
  });
  expect(answers).toEqual(['not-sent', false]);
  expect(worker.propose).toHaveBeenCalledTimes(asked);
  expect(result.current.view.tiles[0]?.status).toBe('kept');

  // 4. Undoing the Keep ends the photo's task, so the result says it takes no more corrections before anyone presses.
  expect(result.current.view.tiles[0]?.engineResult?.correctUntil).toEqual(expect.any(Number));
  await act(() => result.current.undoTile(tile.id));
  expect(result.current.view.tiles[0]).toMatchObject({ engineDraft: true, engineResult: { correctUntil: null } });
});
