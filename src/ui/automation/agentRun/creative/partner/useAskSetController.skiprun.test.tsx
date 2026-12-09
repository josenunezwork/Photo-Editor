// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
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
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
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

it('chat "skip #2" during a run never lets Photo 2 be captured or sent', async () => {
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

  let releaseFirstPropose!: () => void;
  const firstProposeGate = new Promise<void>(resolve => {
    releaseFirstPropose = resolve;
  });
  let firstProposeEntered = false;
  const proposedAssetNames: string[] = [];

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
      const sourceName = request.assets.find((a: { readonly role: string }) => a.role === 'source')?.name ?? '';
      proposedAssetNames.push(sourceName);
      if (!firstProposeEntered) {
        firstProposeEntered = true;
        await firstProposeGate;
      }
      return generalImageTestTurn(request, { kind: 'question', question: 'Which product?', options: ['Left', 'Right'] });
    }),
    imageEdit: vi.fn(),
    experiment: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;

  // Routine model hold is 21_000, so maxModelCostMicros = 30_000 gives concurrency = 1 (Photo 1 runs first, Photo 2 waits in queue).
  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 30_000,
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
  const capturedNames: string[] = [];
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
        capturedNames.push(doc.name);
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

  act(() => {
    expect(result.current.sendTileToEngine(result.current.view.tiles[0]!.id)).toBe(true);
    expect(result.current.sendTileToEngine(result.current.view.tiles[1]!.id)).toBe(true);
  });

  const consent = askSetEngineConsentKey(setup, workerStatus);
  let runPromise!: Promise<void>;
  act(() => {
    runPromise = result.current.startEngine(consent);
  });
  await vi.waitFor(() => expect(firstProposeEntered).toBe(true), { timeout: 10_000 });

  // While Run 1 is working on Photo 1 (Photo 2 has not been captured yet), the person says "skip #2".
  await act(() => result.current.handleFollowUp('skip #2'));
  const skippedPhoto2 = result.current.view.tiles[1]!.skipped;

  await act(async () => {
    releaseFirstPropose();
    await runPromise;
  });

  // Either "skip #2" must be refused while the run is dispatching (so skippedPhoto2 is false, matching toggleSkipTile),
  // OR if "skip #2" marks Photo 2 skipped, startEngine must not capture and send Photo 2 to the provider anyway.
  if (skippedPhoto2) {
    expect(capturedNames).not.toContain('Photo 2');
    expect(proposedAssetNames).not.toContain('Photo 2');
  } else {
    expect(skippedPhoto2).toBe(false);
  }
});

it('chat "skip #2" on a queued photo keeps its queue note for Include', async () => {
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

  const intent = readAskSetRequest('put every product on white', { hasOpenDocument: false, availableSetCount: 3 })!;
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(intent));

  act(() => {
    expect(result.current.sendTileToEngine(result.current.view.tiles[1]!.id)).toBe(true);
  });
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: false, note: COPY.noteWaitingForEngine });

  await act(() => result.current.handleFollowUp('skip #2'));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: true, note: COPY.noteSkippedManual });

  act(() => result.current.toggleSkipTile(result.current.view.tiles[1]!.id));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: false, note: COPY.noteWaitingForEngine });
});
