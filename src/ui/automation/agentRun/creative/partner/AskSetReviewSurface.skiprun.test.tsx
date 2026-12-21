// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { AskSetReviewSurface } from './AskSetReviewSurface';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

const storage = vi.hoisted(() => ({ composite: null as null | ((id: string) => Uint8Array) }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => ({
      width: 20,
      height: 20,
      data: storage.composite ? storage.composite(id) : new Uint8Array(1600).fill(160),
    }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({
  createGeneralImageWorkerClient: () => transport.worker,
}));

const threePhotoProject: LibraryProject = {
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: 3 }, (_, i) => ({
    id: `photo-${i + 1}`,
    title: `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
};

const workerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker',
  runtime: 'ready' as const,
  provider: 'openai',
  model: 'model',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
  generativeReview: {
    version: 'general-image-generative-review-v1' as const,
    executionRevision: 'direct-expert-generative-review-v1' as const,
    ready: true,
  },
  imageService: null,
};

beforeEach(() => {
  storage.composite = null;
  transport.worker = null;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [threePhotoProject], hubProjectId: threePhotoProject.id });
  rememberProjectPhotoSelection(threePhotoProject.id, []);
  let next = 0;
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        next += 1;
        return `blob:preview-${next}`;
      }
      static revokeObjectURL() {}
    },
  );
});

afterEach(() => {
  cleanup();
  generalImageSessionSetup.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setupTwoOpenTabs() {
  const first = createBlankDocument(1, 1, 'First');
  const second = createBlankDocument(1, 1, 'Second');
  useEditorStore.getState().setDocument(first);
  const firstSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(second);
  const secondSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(first);
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [
      { ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'First', session: firstSession },
      { ...createEmptyDocumentTab('tab-2'), kind: 'document', title: 'Second', session: secondSession },
    ],
  });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  return { first, second };
}

it('a skipped queued photo does not keep the toolbar on Stop after the run finishes', async () => {
  const { first, second } = setupTwoOpenTabs();
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      ledgerState: 'ready' as const,
      assignment: null,
      unconfirmed: [],
    })),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Adjust.',
      });
    }),
    experiment: vi.fn(async () => ({
      kind: 'candidate' as const,
      pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' },
      report: { summary: 'Changed.', measurements: {} },
    })),
    imageEdit: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;

  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);

  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
          sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish: vi.fn(),
    },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument(id === 'tab-1' ? first : second);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;

  const intent = readAskSetRequest('replace the background in all open photos with a beach', {
    hasOpenDocument: true,
    availableSetCount: 2,
  })!;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));

  // Skip Photo 2 before the run using the new queued-photo Skip action.
  act(() => result.current.toggleSkipTile(result.current.view.tiles[1]!.id));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: true });

  // Run the engine on Photo 1 until it finishes with a keepable draft.
  await act(() => result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)));
  await vi.waitFor(() => expect(result.current.view.tiles[0]?.afterUrl).toBeTruthy());
  const tile1 = result.current.view.tiles[0]!;
  expect(tile1.enginePreviewCandidateId).toBeTruthy();
  act(() => result.current.markEnginePreviewPresented(tile1.id, tile1.afterUrl!, tile1.enginePreviewCandidateId!));
  expect(result.current.view.engineRunning).toBe(false);
  expect(result.current.view.tiles[0]).toMatchObject({ status: 'ready', checked: true });

  render(
    <AskSetReviewSurface
      view={result.current.view}
      engineCost={null}
      onKeepTile={vi.fn()}
      onKeepAll={vi.fn()}
      onToggleChecked={vi.fn()}
      onToggleSkipTile={vi.fn()}
      onUndoTile={vi.fn()}
      onInspectTile100={vi.fn()}
      onFixTileAtPoint={vi.fn()}
      onCloseInspection={vi.fn()}
      onChangeScope={vi.fn()}
      onChangeFidelity={vi.fn()}
      onStop={vi.fn()}
      onClose={vi.fn()}
      onStartEngine={vi.fn()}
      inline
    />,
  );

  // The run is finished and Photo 1 is ready; the toolbar must offer Keep All, not stay stuck on Stop. Photo 1 is an
  // image-engine result, kept from its own view, so Keep All sweeps nothing and the line under it says so.
  expect(screen.queryByRole('button', { name: COPY.stopPreparing })).toBeNull();
  expect(screen.getByRole('button', { name: COPY.keepAll(0) })).toBeTruthy();
  // It is kept by its own filled Keep, and draws no tick for Keep All to ignore.
  expect(document.querySelector('[data-ask-set-keep="1"]')!.className).toBe(ASK_PRIMARY_CLASS);
  expect(document.querySelector('[data-ask-set-tile="1"] input[type="checkbox"]')).toBeNull();
});

it('withdrawing the only queued photo beside an open task shows no estimate and no Run', async () => {
  const sample = await askPreparationWorkerClient.analyzeSetTile({
    tileId: 'sample',
    width: 20,
    height: 20,
    rgba: new Uint8Array(1600).fill(160),
  });
  if (!sample) throw new Error('Expected analysis');
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({
    ...sample,
    plainBackdrop: false,
    matteConfidence: 'low',
  });

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      ledgerState: 'ready' as const,
      assignment: null,
      unconfirmed: [],
    })),
    propose: vi.fn(async request =>
      generalImageTestTurn(request, { kind: 'question', question: 'Which product?', options: ['Left', 'Right'] }),
    ),
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;

  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-accepted' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);

  const docs = [
    createBlankDocument(1, 1, 'Photo 1'),
    createBlankDocument(1, 1, 'Photo 2'),
    createBlankDocument(1, 1, 'Photo 3'),
  ];
  const actions = {
    applyAskSetFullSize: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn(
      async (source: { tileDocumentId: string }, visit: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
        const idx = Number(source.tileDocumentId.replace('tile-', '')) - 1;
        const doc = docs[idx]!;
        const editor = useEditorStore.getState();
        const prev = editor.captureDocumentSession();
        editor.setDocument(doc);
        try {
          return await visit({ documentId: doc.id, assertActive: () => {} });
        } finally {
          if (prev) editor.restoreDocumentSession(prev);
          else editor.setDocument(null);
        }
      },
    ),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
          sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish: vi.fn(),
    },
  } as unknown as CanvasActions;

  const intent = readAskSetRequest('put every product on white', { hasOpenDocument: false, availableSetCount: 3 })!;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
  const consent = askSetEngineConsentKey(setup, workerStatus);

  // Run 1: send Photo 1 and run; Photo 1 stays open asking "Which product?".
  act(() => {
    expect(result.current.sendTileToEngine(result.current.view.tiles[0]!.id)).toBe(true);
  });
  await act(() => result.current.startEngine(consent));
  expect(result.current.view.tiles[0]?.engineQuestion?.text).toBe('Which product?');

  // Queue Photo 2 for Run 2, then withdraw Photo 2 using the new queued Skip action (0 photos waiting for Run 2).
  act(() => {
    expect(result.current.sendTileToEngine(result.current.view.tiles[1]!.id)).toBe(true);
  });
  act(() => {
    result.current.toggleSkipTile(result.current.view.tiles[1]!.id);
  });

  render(
    <AskSetReviewSurface
      view={result.current.view}
      engineCost={{
        connectionState: 'connected',
        perPhotoCostMicros: 40_000,
        spendingLimitMicros: 500_000,
        onOpenEngine: vi.fn(),
        consentKey: consent,
        recipients: 'openai',
        sharePreviews: true,
        imageServiceEnabled: false,
      }}
      onKeepTile={vi.fn()}
      onKeepAll={vi.fn()}
      onToggleChecked={vi.fn()}
      onToggleSkipTile={vi.fn()}
      onUndoTile={vi.fn()}
      onInspectTile100={vi.fn()}
      onFixTileAtPoint={vi.fn()}
      onCloseInspection={vi.fn()}
      onChangeScope={vi.fn()}
      onChangeFidelity={vi.fn()}
      onStop={vi.fn()}
      onClose={vi.fn()}
      onStartEngine={vi.fn()}
      inline
    />,
  );

  // Zero photos are queued for Run 2, so the surface must not estimate 2 photos ($0.08) or offer a dead Run button.
  expect(screen.queryByText(COPY.engineCost(2, generalImageMoney(80_000)))).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.runEngine })).toBeNull();
});
