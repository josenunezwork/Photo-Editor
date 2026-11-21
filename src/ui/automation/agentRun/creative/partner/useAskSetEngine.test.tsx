// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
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

it.each(['unchanged', 'changed', 'stopped', 'clarified'] as const)('checks the set engine lifecycle (%s)', async scenario => {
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
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
    provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => generalImageTestTurn(request, request.role === 'planner'
      ? scenario === 'clarified' && !request.userDirections.length
        ? { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] }
        : { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Adjust.' }
      : { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] })),
    experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' }, report: { summary: 'Changed.', measurements: {} } })),
    imageEdit: vi.fn(), cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000,
    pace: scenario === 'clarified' ? 'until-accepted' as const : 'until-complete' as const, allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  const publish = vi.fn(async ({ binding }: { binding: { documentId: string; revision: number; generation: number } }) => {
    const before = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Keep', before, { ...before, name: 'Kept' });
    return { status: 'published' as const, historyEntryId: 'keep', layerId: 'layer', form: 'replacement' as const, binding, sourceKey: null };
  });
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: { capture: vi.fn(async () => {
      const doc = useEditorStore.getState().document!;
      return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
        asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
    }), publish },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      const doc = id === 'tab-1' ? first : second;
      useEditorStore.getState().setDocument(doc);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;
  const intent = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 });
  if (!intent) throw new Error('No set request');
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
  if (scenario === 'stopped') {
    await act(async () => {
      const pending = result.current.startEngine(askSetEngineConsentKey(setup, status));
      result.current.stop();
      await pending;
    });
    expect(actions.generalImage!.capture).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    return;
  }
  await act(() => result.current.startEngine(askSetEngineConsentKey(setup, status)));
  expect(publish).not.toHaveBeenCalled();
  if (scenario === 'clarified') {
    const pending = result.current.view.tiles[0]!;
    expect(pending.engineQuestion?.text).toBe('Which color?');
    const before = vi.mocked(worker.propose).mock.calls.length;
    await act(() => result.current.answerEngineQuestion(pending.id, { ...pending.engineQuestion!, intentRevision: -1 }, 'Blue'));
    expect(worker.propose).toHaveBeenCalledTimes(before);
    await act(() => result.current.answerEngineQuestion(pending.id, pending.engineQuestion!, 'Blue'));
    expect(vi.mocked(worker.propose).mock.calls.some(([request]) => request.userDirections.some(words => words.includes('Blue')))).toBe(true);
  }
  await waitFor(() => expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy());
  const tile = result.current.view.tiles[0]!;
  await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, 'stale-candidate'));
  await act(() => result.current.keepTile(tile.id));
  expect(publish).not.toHaveBeenCalled();
  await act(() => result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
  expect(result.current.view.tiles[0]?.status).toBe('ready');
  if (scenario === 'changed') act(() => useEditorStore.setState({ document: { ...first, revision: first.revision + 1 } }));
  await act(() => result.current.keepTile(tile.id));
  if (scenario === 'changed') {
    expect(publish).not.toHaveBeenCalled();
    expect(result.current.view.tiles[0]?.status).not.toBe('kept');
    return;
  }
  expect(publish).toHaveBeenCalledOnce();
  expect(result.current.view.tiles[0]?.status).toBe('kept');
  await act(() => result.current.undoTile(tile.id));
  expect(useEditorStore.getState().document).toBe(first);
  expect(result.current.view.tiles[0]?.status).toBe('undone');
});
