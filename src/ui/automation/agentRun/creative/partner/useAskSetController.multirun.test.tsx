// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import * as pixels from '@/lib/automation/generalImage/pixels';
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
import { ASK_SET_COPY } from './askSetCopy';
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

const project: LibraryProject = {
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: 2 }, (_, i) => ({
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

beforeEach(() => {
  storage.composite = null;
  transport.worker = null;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, []);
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

it('1. SPEND-CAP: retry after allowance exhaustion must not mint a fresh full-allowance assignment beyond the set cap', async () => {
  const { first, second } = setupTwoOpenTabs();
  const capMicros = 30_000; // routine hold is 21_000, so cap covers 1 photo if each photo settles 20_000
  const settledByAssignment = new Map<string, number>();

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null) => {
      if (!assignmentId) throw new Error('Expected assignment');
      const settled = settledByAssignment.get(assignmentId) ?? 0;
      const remaining = Math.max(0, capMicros - settled);
      const assignment = {
        assignmentId,
        allowanceMicros: 0,
        modelAllowanceMicros: capMicros,
        totalAllowanceMicros: capMicros,
        heldMicros: 0,
        settledMicros: settled,
        settledModelMicros: settled,
        settledImageMicros: 0,
        unconfirmedMicros: 0,
        remainingMicros: remaining,
        remainingModelMicros: remaining,
        remainingImageMicros: 0,
        calls: [],
      };
      return { version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment, unconfirmed: [] };
    }),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      }
      if (request.assignmentId) {
        settledByAssignment.set(request.assignmentId, (settledByAssignment.get(request.assignmentId) ?? 0) + 20_000);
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
    maxModelCostMicros: capMicros,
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
  const consent = askSetEngineConsentKey(setup, workerStatus);

  await act(() => result.current.startEngine(consent));
  expect(result.current.view.tiles[1]).toMatchObject({
    status: 'error',
    note: COPY.engineAllowanceExhausted,
  });
  // The set's allowance is spent: the photo is not offered a Retry that would open a fresh one.
  expect(result.current.view.tiles[1]?.engineRetry).toBeFalsy();

  // Retrying the allowance-exhausted tile under the same 30_000-micros set cap must not spend 40_000 micros total.
  act(() => {
    result.current.retryTile(result.current.view.tiles[1]!.id);
  });
  await act(() => result.current.startEngine(consent));

  const totalSettledAcrossSet = [...settledByAssignment.values()].reduce((sum, v) => sum + v, 0);
  expect(totalSettledAcrossSet).toBeLessThanOrEqual(capMicros);
});

it('2a. multi-run abort bug: a failed second engine run breaks answering an open question from the first run', async () => {
  const { first, second } = setupTwoOpenTabs();
  let failNextStatus = false;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => {
      if (failNextStatus) {
        failNextStatus = false;
        throw new Error('temporary status failure');
      }
      return workerStatus;
    }),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => {
      if (!request.userDirections.length) {
        return generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] });
      }
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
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
    pace: 'until-accepted' as const,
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
        if (doc === second) return null; // Photo 2 fails capture in Run 1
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
  const consent = askSetEngineConsentKey(setup, workerStatus);

  // Run 1: Photo 1 pauses at question "Which color?", Photo 2 fails capture.
  await act(() => result.current.startEngine(consent));
  expect(result.current.view.tiles[0]?.engineQuestion?.text).toBe('Which color?');
  expect(result.current.view.tiles[1]?.status).toBe('error');

  // Retry Photo 2; Run 2 experiences a transient worker.status error.
  act(() => {
    expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true);
  });
  failNextStatus = true;
  await act(() => result.current.startEngine(consent));

  // Photo 1's task from Run 1 is still open and showing its question; answering it must work.
  const pending = result.current.view.tiles[0]!;
  expect(pending.engineQuestion?.text).toBe('Which color?');
  await act(() => result.current.answerEngineQuestion(pending.id, pending.engineQuestion!, 'Blue'));
  expect(vi.mocked(worker.propose).mock.calls.some(([req]) => req.userDirections.some(w => w.includes('Blue')))).toBe(true);
});

it('2b. multi-run abort bug: after a second engine run, stop() fails to abort the first run preview signal', async () => {
  const { first, second } = setupTwoOpenTabs();
  const encode = pixels.createGeneralImagePreview;
  let gateActive = false;
  let finishThumbnail!: () => void;
  const thumbnailGate = new Promise<void>(resolve => {
    finishThumbnail = resolve;
  });
  let pendingThumbnails = 0;
  vi.spyOn(pixels, 'createGeneralImagePreview').mockImplementation(async (image, id, role) => {
    if (gateActive && role === 'candidate' && id === 'candidate-1') {
      pendingThumbnails += 1;
      await thumbnailGate;
    }
    return encode(image, id, role);
  });

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => {
      if (!request.userDirections.length) {
        return generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] });
      }
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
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
    pace: 'until-accepted' as const,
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
        if (doc === second) return null;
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
  const consent = askSetEngineConsentKey(setup, workerStatus);

  // Run 1 leaves Photo 1 asking "Which color?" under abort1; Run 2 retries Photo 2 and overwrites engineAbortRef with abort2.
  await act(() => result.current.startEngine(consent));
  act(() => {
    result.current.retryTile(result.current.view.tiles[1]!.id);
  });
  await act(() => result.current.startEngine(consent));

  gateActive = true;
  const pendingTile = result.current.view.tiles[0]!;
  let answering!: Promise<void>;
  await act(async () => {
    answering = result.current.answerEngineQuestion(pendingTile.id, pendingTile.engineQuestion!, 'Blue');
  });
  try {
    await waitFor(() => expect(pendingThumbnails).toBeGreaterThan(0));
    expect(result.current.view.tiles[0]?.afterUrl).toBeNull();

    act(() => result.current.stop());
    await act(async () => {
      finishThumbnail();
      await answering;
    });
    // Just like useAskSetEngine.test.tsx ('stopped-thumbnail'), a stopped tile must not commit afterUrl after stop().
    expect(result.current.view.tiles[0]?.afterUrl).toBeNull();
  } finally {
    finishThumbnail();
    await answering;
  }
});

it('3a. skip/include bug: preparation error tile loses previewFailed note when skipped and included again via button', async () => {
  storage.composite = (id: string) => {
    if (id === 'tile-2') throw new Error('corrupt file');
    return new Uint8Array(1600).fill(200);
  };
  const intent = readAskSetRequest('make every photo warmer', { hasOpenDocument: false, availableSetCount: 2 })!;
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(intent));

  const failed = result.current.view.tiles[1]!;
  expect(failed).toMatchObject({ status: 'error', skipped: false, note: ASK_SET_COPY.previewFailed });

  act(() => result.current.toggleSkipTile(failed.id));
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: true, note: COPY.noteSkippedManual });
  act(() => result.current.toggleSkipTile(failed.id));
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: false, note: ASK_SET_COPY.previewFailed });
});

it('3b. skip/include bug: chat follow-up "include #2" overwrites an error tile cause with defaultNote', async () => {
  storage.composite = (id: string) => {
    if (id === 'tile-2') throw new Error('corrupt file');
    return new Uint8Array(1600).fill(200);
  };
  const intent = readAskSetRequest('make every photo warmer', { hasOpenDocument: false, availableSetCount: 2 })!;
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(intent));

  act(() => result.current.toggleSkipTile(result.current.view.tiles[1]!.id));
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: true });
  await act(() => result.current.handleFollowUp('include #2'));
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: false, note: ASK_SET_COPY.previewFailed });
});

it('4. engine estimate bug: already-open needs-input tasks from Run 1 are double-counted in Run 2 estimate', async () => {
  const sample = await askPreparationWorkerClient.analyzeSetTile({
    tileId: 'sample',
    width: 20,
    height: 20,
    rgba: new Uint8Array(1600).fill(160),
  });
  if (!sample) throw new Error('Expected analysis');
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({ ...sample, plainBackdrop: false, matteConfidence: 'low' });

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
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

  const doc1 = createBlankDocument(1, 1, 'Photo 1');
  const doc2 = createBlankDocument(1, 1, 'Photo 2');
  const actions = {
    applyAskSetFullSize: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn(
      async (source: { tileDocumentId: string }, visit: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
        const doc = source.tileDocumentId === 'tile-1' ? doc1 : doc2;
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

  const intent = readAskSetRequest('put every product on white', { hasOpenDocument: false, availableSetCount: 2 })!;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
  const consent = askSetEngineConsentKey(setup, workerStatus);

  // Send Photo 1 to engine; Run 1 leaves Photo 1 open at needs-input ("Which product?").
  act(() => {
    expect(result.current.sendTileToEngine(result.current.view.tiles[0]!.id)).toBe(true);
  });
  await act(() => result.current.startEngine(consent));
  expect(result.current.view.tiles[0]?.engineQuestion?.text).toBe('Which product?');

  // Now send Photo 2 to engine: only 1 photo (Photo 2) will start in Run 2.
  act(() => {
    expect(result.current.sendTileToEngine(result.current.view.tiles[1]!.id)).toBe(true);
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
    />,
  );
  // Only Photo 2 is queued for the new run; Photo 1 already has an open task.
  expect(screen.getByText(COPY.engineCost(1, generalImageMoney(40_000)))).toBeTruthy();
});

function planningWorker(assignmentIds: string[]): GeneralImageWorkerPort {
  return {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null) => {
      if (!assignmentId) throw new Error('Expected assignment');
      if (!assignmentIds.includes(assignmentId)) assignmentIds.push(assignmentId);
      const assignment = {
        assignmentId, allowanceMicros: 0, modelAllowanceMicros: 1_000_000, totalAllowanceMicros: 1_000_000,
        heldMicros: 0, settledMicros: 1_000, settledModelMicros: 1_000, settledImageMicros: 0, unconfirmedMicros: 0,
        remainingMicros: 999_000, remainingModelMicros: 999_000, remainingImageMicros: 0, calls: [],
      };
      return { version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment, unconfirmed: [] };
    }),
    propose: vi.fn(async request => generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] })),
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
}

it('5. SPEND-CAP: a Retry after an engine error runs on the set assignment and keeps the spend line', async () => {
  const { first, second } = setupTwoOpenTabs();
  const assignmentIds: string[] = [];
  transport.worker = planningWorker(assignmentIds);
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-accepted' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);
  let secondReadable = false;
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        if (doc === second && !secondReadable) return null;
        return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
      }),
      publish: vi.fn(),
    },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument(id === 'tab-1' ? first : second);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;
  const intent = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
  const consent = askSetEngineConsentKey(setup, workerStatus);

  await act(() => result.current.startEngine(consent));
  await waitFor(() => expect(result.current.view.engineSpend).toBeTruthy());
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'error', engineRetry: true });
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  // What the set already spent stays on the bar while the person decides to run again.
  expect(result.current.view.engineSpend).toBeTruthy();
  secondReadable = true;
  await act(() => result.current.startEngine(consent));
  expect(result.current.view.tiles[1]?.engineQuestion?.text).toBe('Which color?');
  const proposed = vi.mocked((transport.worker as GeneralImageWorkerPort).propose).mock.calls.map(([request]) => request.assignmentId);
  expect(new Set([...assignmentIds, ...proposed])).toEqual(new Set([assignmentIds[0]]));
  act(() => result.current.stop());
});

it('6. a photo queued for the engine can be skipped before the run, and the run leaves it alone', async () => {
  const { first, second } = setupTwoOpenTabs();
  const assignmentIds: string[] = [];
  transport.worker = planningWorker(assignmentIds);
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-accepted' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);
  const capture = vi.fn(async () => {
    const doc = useEditorStore.getState().document!;
    return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
      asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
  });
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: { capture, publish: vi.fn() },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument(id === 'tab-1' ? first : second);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;
  const intent = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(intent));
  expect(result.current.view.tiles.map(tile => tile.status)).toEqual(['needs-engine', 'needs-engine']);

  const { container, unmount } = render(
    <AskSetReviewSurface view={result.current.view} engineCost={null} onKeepTile={vi.fn()} onKeepAll={vi.fn()}
      onToggleChecked={vi.fn()} onToggleSkipTile={vi.fn()} onUndoTile={vi.fn()} onInspectTile100={vi.fn()}
      onFixTileAtPoint={vi.fn()} onCloseInspection={vi.fn()} onChangeScope={vi.fn()} onChangeFidelity={vi.fn()}
      onStop={vi.fn()} onClose={vi.fn()} onStartEngine={vi.fn()} inline />,
  );
  const skip = container.querySelector<HTMLButtonElement>('[data-ask-set-skip="2"]');
  expect(skip?.disabled).toBe(false);
  unmount();

  const queuedNote = result.current.view.tiles[1]!.note;
  act(() => result.current.toggleSkipTile(result.current.view.tiles[1]!.id));
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: true, status: 'needs-engine' });
  await act(() => result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)));
  expect(capture).toHaveBeenCalledTimes(1);
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: true, status: 'needs-engine' });
  act(() => result.current.stop());
  act(() => result.current.toggleSkipTile(result.current.view.tiles[1]!.id));
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: false, status: 'needs-engine', note: queuedNote });
});
