// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageCanvasPort,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { useAskSetController } from './useAskSetController';

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

const slotMock = vi.hoisted(() => ({ holdNextAcquire: null as Promise<void> | null, waiting: 0 }));
vi.mock('@/automationRuntime/generalImage/generalImageActiveItemSlots', async importOriginal => {
  const real = await importOriginal<typeof import('@/automationRuntime/generalImage/generalImageActiveItemSlots')>();
  return {
    ...real,
    acquireGeneralImageActiveItemSlot: async (signal: AbortSignal) => {
      if (slotMock.holdNextAcquire) {
        slotMock.waiting += 1;
        await slotMock.holdNextAcquire;
      }
      return real.acquireGeneralImageActiveItemSlot(signal);
    },
  };
});

const ops = vi.hoisted(() => ({
  failAnalyze: null as null | ((rgba0: number) => boolean),
  sharpnessFor: null as null | ((centreByte: number) => number | undefined),
}));
vi.mock('@/ui/canvas/agent/partner/askSetWorkerOps', async importOriginal => {
  const real = await importOriginal<typeof import('@/ui/canvas/agent/partner/askSetWorkerOps')>();
  return {
    ...real,
    analyzeSetTileInWorker: async (payload: Parameters<typeof real.analyzeSetTileInWorker>[0]) => {
      if (ops.failAnalyze?.(payload.rgba[0]!)) throw new Error('worker analyse failed');
      const result = await real.analyzeSetTileInWorker(payload);
      const centre = payload.rgba[(10 * 20 + 10) * 4]!;
      const overrideSharp = ops.sharpnessFor?.(centre);
      return overrideSharp !== undefined ? { ...result, sharpnessScore: overrideSharp } : result;
    },
  };
});

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
  };
});

const segmentation = vi.hoisted(() => ({
  face: null as null | FaceConfidenceGridV1 | ((docId?: string) => FaceConfidenceGridV1 | null),
  cutout: null as null | (() => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (
    source: { documentId?: string },
    _signal: unknown,
    _inference: unknown,
    options: { onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void; onPersonMatte?: (matte: Uint8Array | null) => void },
  ) => {
    const face = typeof segmentation.face === 'function' ? segmentation.face(source?.documentId) : segmentation.face;
    options.onFaceGrid?.(face);
    // The selfie model's person matte, when asked: all background (the face is print on the clicked product).
    options.onPersonMatte?.(new Uint8Array(20 * 20));
    return segmentation.cutout?.() ?? null;
  },
}));

const storage = vi.hoisted(() => ({
  composite: null as null | ((id: string, call: number) => Uint8Array | Promise<Uint8Array>),
  calls: new Map<string, number>(),
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => {
      const call = (storage.calls.get(id) ?? 0) + 1;
      storage.calls.set(id, call);
      return {
        width: 20,
        height: 20,
        data: storage.composite ? await storage.composite(id, call) : new Uint8Array(1600).fill(160),
      };
    },
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const makeProject = (count: number, titles?: readonly string[]): LibraryProject => ({
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({
    id: `photo-${i + 1}`,
    title: titles?.[i] ?? `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
});

const baseStatus: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker',
  runtime: 'ready',
  provider: 'openai',
  model: 'model',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
  generativeReview: {
    version: 'general-image-generative-review-v1',
    executionRevision: 'direct-expert-generative-review-v1',
    ready: true,
  },
  imageService: null,
};

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => {
    open = resolve;
  });
  return { opened, open };
}

const leftHeld: (() => void)[] = [];
const settle = () => act(async () => {
  await new Promise(resolve => setTimeout(resolve, 30));
});

const request = (words: string, count: number, hasOpenDocument = false) =>
  readAskSetRequest(words, { hasOpenDocument, availableSetCount: count })!;

const opaqueOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

const FACE: FaceConfidenceGridV1 = {
  grid: new Float32Array(256 * 256).fill(0.95),
  portraitEvidence: true,
  preprocess: {
    kind: 'rgba8-aspect-fit-letterbox-256-v1',
    sourceWidth: 20,
    sourceHeight: 20,
    padLeft: 0,
    padTop: 0,
    resizedWidth: 256,
    resizedHeight: 256,
  },
};

const CHOOSABLE_FACE: FaceConfidenceGridV1 = {
  grid: Float32Array.from({ length: 256 * 256 }, (_, i) => {
    // A face printed in the middle of the product: a weak face the selfie model calls background (no person).
    const x = (i % 256 + 0.5) / 256, y = (Math.floor(i / 256) + 0.5) / 256;
    return x >= 0.4 && x < 0.6 && y >= 0.4 && y < 0.6 ? 1 : 0;
  }),
  portraitEvidence: false,
  preprocess: {
    kind: 'rgba8-aspect-fit-letterbox-256-v1',
    sourceWidth: 20,
    sourceHeight: 20,
    padLeft: 0,
    padTop: 0,
    resizedWidth: 256,
    resizedHeight: 256,
  },
};

function productOnPlainBackdrop(value = 60, cut = false) {
  const rgba = new Uint8Array(20 * 20 * 4);
  const alpha = new Uint8Array(20 * 20);
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      const i = y * 20 + x;
      const inside = x >= 6 && x < 14 && y >= 5 && y < 15;
      alpha[i] = inside ? 255 : 0;
      rgba.set(inside ? [value, value - 8, value - 16, 255] : [236, 236, 238, cut ? 0 : 255], i * 4);
    }
  }
  return { rgba, alpha };
}

beforeEach(() => {
  transport.worker = null;
  slotMock.holdNextAcquire = null;
  slotMock.waiting = 0;
  ops.failAnalyze = null;
  ops.sharpnessFor = null;
  segmentation.face = null;
  segmentation.cutout = null;
  storage.composite = null;
  storage.calls.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [makeProject(2)], hubProjectId: 'project' });
  rememberProjectPhotoSelection('project', []);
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
  for (const open of leftHeld.splice(0)) open();
  generalImageSessionSetup.clear();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function send(hook: ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>, text: string) {
  const sent: string[] = [];
  await act(async () => {
    await hook.result.current.handleFollowUp(text, () => (reply: string) => {
      sent.push(reply);
    });
  });
  await settle();
  return sent;
}

function twoTabs() {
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
  return { first, second };
}

it('Finding 1a (SPEND-CAP / KEEP-FULL-SIZE: visitSource in withPreviewSource still checks Run current() !abort.signal.aborted): after Stop on an idle paid question, answering charges paid imageEdit but registerCanonicalRegion returns null so canonical-key Keep refuses to publish the paid draft', async () => {
  async function runScenario(stopBeforeAuthorize: boolean) {
    useLibraryStore.setState({ projects: [], hubProjectId: null });
    const { first, second } = twoTabs();
    const paidStatus: GeneralImageWorkerStatus = {
      ...baseStatus,
      imageService: { provider: 'openai', model: 'fixture-image', executionRevision: 'fixture-v1', maxCostMicrosPerCall: 100_000 },
    };
    const imageEditCalls = { count: 0 };
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => paidStatus),
      deliveryGateStatus: vi.fn(async () => null),
      spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
      propose: vi.fn(async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
        }
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Replace the background.', layerId: 'l-1' }],
          queries: [],
          pre: [{
            id: 'l-1',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { generative: { prompt: 'Replace the background.', refs: [] } },
            detail: 'none',
          }],
          reframe: null,
          post: [],
          summary: 'Replace the background.',
        });
      }),
      authorizeWholePhoto: vi.fn(async req => ({ ...req, grantedBy: 'user-click' as const, expiresAt: Date.now() + 60_000 })),
      imageEdit: vi.fn(async () => {
        imageEditCalls.count += 1;
        return {
          pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' },
          summary: 'Changed.',
          measurements: {},
          chargedMicros: 100_000,
          costStatus: 'actual' as const,
        };
      }),
      cancel: vi.fn(async () => undefined),
      experiment: vi.fn(async () => { throw new Error('unexpected'); }),
    };
    transport.worker = worker;
    const setup = {
      pairingAddress: 'test',
      sharePreviews: true,
      maxModelCostMicros: 1_000_000,
      pace: 'until-complete' as const,
      allowImageServices: true,
      maxImageCostMicros: 200_000,
      imageServiceName: 'openai / fixture-image',
    };
    generalImageSessionSetup.set(setup);
    generalImageConnection.paired(paidStatus);

    const registeredKeys = new Set<string>();
    let keySeq = 0;
    const registerCanonicalRegion = vi.fn<NonNullable<GeneralImageCanvasPort['registerCanonicalRegion']>>(async () => {
      const key = `canonical-key-${++keySeq}`;
      registeredKeys.add(key);
      return key;
    });
    const deferCanonicalRegion = vi.fn<NonNullable<GeneralImageCanvasPort['deferCanonicalRegion']>>(async (_binding, key) => {
      if (!registeredKeys.has(key)) return null;
      return async () => key;
    });
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async req => {
      if (req.areaEdit === true && (typeof req.canonicalRegionKey !== 'string' || !registeredKeys.has(req.canonicalRegionKey))) {
        return { status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion };
      }
      const before = useEditorStore.getState().document!;
      useEditorStore.getState().commitDocumentChange('Keep', before, { ...before, name: 'Kept' });
      return {
        status: 'published' as const,
        historyEntryId: 'keep',
        layerId: 'layer',
        form: 'replacement' as const,
        binding: req.binding,
        sourceKey: null,
      };
    });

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
        registerCanonicalRegion,
        deferCanonicalRegion,
        publish,
      },
      switchDocumentTab: vi.fn(async (id: string) => {
        if (useDocumentTabsStore.getState().activeTabId === id) return;
        useEditorStore.getState().setDocument(id === 'tab-1' ? first : second);
        useDocumentTabsStore.setState({ activeTabId: id });
      }),
    } as unknown as CanvasActions;

    const hook = renderHook(() => useAskSetController({ actions }));
    await act(() => hook.result.current.startSetDraft(request('generate a beach background in all open photos', 2, true)));
    await act(() => hook.result.current.startEngine(askSetEngineConsentKey(setup, paidStatus)));
    await waitFor(() => expect(hook.result.current.view.tiles[0]!.engineWholePhotoQuestion).toBeTruthy());

    if (stopBeforeAuthorize) {
      act(() => hook.result.current.stop());
      await settle();
    }

    const q = hook.result.current.view.tiles[0]!.engineWholePhotoQuestion!;
    await act(() => hook.result.current.authorizeEngineWholePhoto('tab-1', q));
    await waitFor(() => expect(hook.result.current.view.tiles[0]!.afterUrl).toBeTruthy());
    const draft = hook.result.current.view.tiles[0]!;
    await act(() => hook.result.current.markEnginePreviewPresented('tab-1', draft.afterUrl!, draft.enginePreviewCandidateId!));
    expect(hook.result.current.view.tiles[0]!.status).toBe('ready');
    await act(() => hook.result.current.keepTile('tab-1'));
    const statusAfterKeep = hook.result.current.view.tiles[0]!.status;
    const registerCount = registerCanonicalRegion.mock.calls.length;
    const paidImageCount = imageEditCalls.count;
    hook.unmount();
    cleanup();
    generalImageSessionSetup.clear();
    return { paidImageCount, registerCount, statusAfterKeep };
  }

  expect(await runScenario(false)).toEqual({ paidImageCount: 1, registerCount: 1, statusAfterKeep: 'kept' });
  expect(await runScenario(true)).toEqual({ paidImageCount: 1, registerCount: 1, statusAfterKeep: 'kept' });
});

it('Finding 1b (stopEngineWork early return when released.size === 0): under concurrency 1, photo 1 is preserved idle on its paid question while photo 2 is capturing when Stop fires, leaving engineStarted === true and permanently hiding Run for photo 2', async () => {
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  const { first, second } = twoTabs();
  const secondCapture = gate();
  leftHeld.push(secondCapture.open);
  let captures = 0;

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => baseStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async req =>
      generalImageTestTurn(req, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] })),
    imageEdit: vi.fn(async () => { throw new Error('unexpected'); }),
    cancel: vi.fn(async () => undefined),
    experiment: vi.fn(async () => { throw new Error('unexpected'); }),
  };
  transport.worker = worker;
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
  generalImageConnection.paired(baseStatus);

  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
        captures += 1;
        if (captures === 2) await secondCapture.opened;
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

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('replace the background in all open photos with a beach', 2, true)));
  let runPromise!: Promise<void>;
  act(() => {
    runPromise = hook.result.current.startEngine(askSetEngineConsentKey(setup, baseStatus));
  });
  await waitFor(() => {
    expect(hook.result.current.view.tiles[0]!.engineQuestion?.text).toBe('Which color?');
    expect(captures).toBe(2);
  });

  act(() => hook.result.current.stop());
  secondCapture.open();
  await act(() => runPromise);
  await settle();

  expect(hook.result.current.view.tiles[0]!.engineQuestion?.text).toBe('Which color?');
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: false });
  expect(hook.result.current.view.tiles[1]!.engineTaskOpen ?? false).toBe(false);
  expect(hook.result.current.view.engineStarted).toBe(false);
});

it('Finding 1c (SPEND-CAP: engineRepliesInFlightRef marked before pre-dispatch slot wait): Stop while resumeEnginePhoto awaits acquireGeneralImageActiveItemSlot before controller.answer destroys the idle paid question and causes a double charge on Run', async () => {
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  const { first, second } = twoTabs();
  const slotGate = gate();
  leftHeld.push(slotGate.open);

  let proposeCalls = 0;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => baseStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async req => {
      proposeCalls += 1;
      return generalImageTestTurn(req, { kind: 'question', question: 'Which color?', options: ['Blue', 'Green'] });
    }),
    imageEdit: vi.fn(async () => { throw new Error('unexpected'); }),
    cancel: vi.fn(async () => undefined),
    experiment: vi.fn(async () => { throw new Error('unexpected'); }),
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
  generalImageConnection.paired(baseStatus);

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

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('replace the background in all open photos with a beach', 2, true)));
  const consent = askSetEngineConsentKey(setup, baseStatus);
  await act(() => hook.result.current.startEngine(consent));
  await waitFor(() => expect(hook.result.current.view.tiles.map(t => t.engineQuestion?.text)).toEqual(['Which color?', 'Which color?']));
  expect(proposeCalls).toBe(2);

  slotMock.holdNextAcquire = slotGate.opened;
  const q = hook.result.current.view.tiles[0]!.engineQuestion!;
  let answerPromise!: Promise<void>;
  act(() => {
    answerPromise = hook.result.current.answerEngineQuestion('tab-1', q, 'Blue');
  });
  await waitFor(() => expect(slotMock.waiting).toBe(1));

  act(() => hook.result.current.stop());
  slotMock.holdNextAcquire = null;
  slotGate.open();
  await act(() => answerPromise);
  await settle();

  expect(proposeCalls).toBe(2);
  await act(() => hook.result.current.startEngine(consent));
  await settle();
  expect(proposeCalls).toBe(2);
  expect(hook.result.current.view.tiles[0]!.engineQuestion?.text).toBe('Which color?');
});

it('Finding 2a (settleRetryJudgement freezes empty 0-sample tone pool and marks ctx.reached when first Retry fails before transient outage clears): later Retries render untoned and settle wrong blur median [false,false,false] instead of [true,false,false]', async () => {
  useLibraryStore.setState({ projects: [makeProject(3)], hubProjectId: 'project' });
  const levels: Record<string, number> = { 'tile-1': 110, 'tile-2': 135, 'tile-3': 161 };
  storage.composite = id => opaqueOf(levels[id]!);
  ops.sharpnessFor = b => (b === 110 ? 30 : 200);

  const controlHook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => controlHook.result.current.startSetDraft(request('make them all match each other', 3)));
  const want = controlHook.result.current.view.tiles.map(t => ({
    status: t.status,
    isBlurry: t.isBlurry,
    matched: t.toneOutcome?.matched ?? false,
    brightnessScore: t.brightnessScore,
  }));
  expect(want.map(t => [t.isBlurry, t.matched])).toEqual([[true, true], [false, false], [false, true]]);
  controlHook.unmount();

  let outage = true;
  ops.failAnalyze = () => outage;
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('make them all match each other', 3)));
  expect(hook.result.current.view.tiles.map(t => t.status)).toEqual(['error', 'error', 'error']);

  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.status).toBe('error'));

  outage = false;
  for (const id of ['photo-1', 'photo-2', 'photo-3']) {
    act(() => { expect(hook.result.current.retryTile(id)).toBe(true); });
    await waitFor(() => expect(hook.result.current.view.tiles.find(t => t.id === id)!.status).toBe('ready'));
  }

  const got = hook.result.current.view.tiles.map(t => ({
    status: t.status,
    isBlurry: t.isBlurry,
    matched: t.toneOutcome?.matched ?? false,
    brightnessScore: t.brightnessScore,
  }));
  expect(got).toEqual(want);
});

it('Finding 2b (settleRetryJudgement loses local measuredSharpness on mid-settle Stop while ctx.reached persists): stopping a Retry after measuring #1 (200) and #2 (200) before #3 (30) settles median=30 instead of 200 on the next Retry', async () => {
  useLibraryStore.setState({ projects: [makeProject(3)], hubProjectId: 'project' });
  const levels: Record<string, number> = { 'tile-1': 110, 'tile-2': 135, 'tile-3': 161 };
  ops.sharpnessFor = b => (b === 161 ? 30 : 200);

  const firstRead = gate();
  const settleThirdRead = gate();
  leftHeld.push(firstRead.open, settleThirdRead.open);
  storage.composite = async (id, call) => {
    if (id === 'tile-1' && call === 1) await firstRead.opened;
    if (id === 'tile-3' && call === 1) await settleThirdRead.opened;
    return opaqueOf(levels[id]!);
  };

  const hook = renderHook(() => useAskSetController({ actions: null }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request('make them all match each other', 3)); });
  await waitFor(() => expect(storage.calls.get('tile-1')).toBe(1));
  act(() => hook.result.current.stop());
  firstRead.open();
  await act(() => prep);

  act(() => { expect(hook.result.current.retryTile('photo-3')).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-3')).toBe(1));
  act(() => hook.result.current.stop());
  settleThirdRead.open();
  await waitFor(() => expect(hook.result.current.view.tiles[2]!.status).toBe('error'));
  await settle();

  for (const id of ['photo-3', 'photo-1', 'photo-2']) {
    act(() => { expect(hook.result.current.retryTile(id)).toBe(true); });
    await waitFor(() => expect(hook.result.current.view.tiles.find(t => t.id === id)!.status).toBe('ready'));
  }
  expect(hook.result.current.view.tiles.map(t => t.isBlurry)).toEqual([false, false, true]);
});

it('Finding 2c (fixTileAtPoint on a set stopped before settle plans tone against unsettled partial frozenToneSamplesRef): point-fixing mug_1 before retrying mug_2 and mug_3 leaves mug_1 untoned (noPeers) and diverges from Retry of mug_1', async () => {
  const { alpha } = productOnPlainBackdrop(60, false);
  useLibraryStore.setState({ projects: [makeProject(3, ['mug_1', 'mug_2', 'mug_3'])], hubProjectId: 'project' });
  const levels: Record<string, number> = { 'tile-1': 60, 'tile-2': 120, 'tile-3': 170 };
  const thirdRead = gate();
  leftHeld.push(thirdRead.open);
  storage.composite = async (id, call) => {
    if (id === 'tile-3' && call === 1) await thirdRead.opened;
    return productOnPlainBackdrop(levels[id]!, id !== 'tile-1').rgba;
  };
  segmentation.face = docId => (docId === 'photo-1' ? CHOOSABLE_FACE : null);
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' });

  const hook = renderHook(() => useAskSetController({ actions: null }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request('put them on white and match the tones', 3)); });
  await waitFor(() => expect(storage.calls.get('tile-3')).toBe(1));
  act(() => hook.result.current.stop());
  thirdRead.open();
  await act(() => prep);

  expect(hook.result.current.view.tiles[0]!.subjectReview).toBe('choose-product');
  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.5, y: 0.5 }));
  const fixedOutcome = hook.result.current.view.tiles[0]!.toneOutcome;

  for (const id of ['photo-2', 'photo-3']) {
    act(() => { expect(hook.result.current.retryTile(id)).toBe(true); });
    await waitFor(() => expect(hook.result.current.view.tiles.find(t => t.id === id)!.status).toBe('ready'));
  }
  expect(hook.result.current.view.tiles.slice(1).map(t => t.toneOutcome?.matchedGroup)).toEqual(['sku:mug', 'sku:mug']);
  expect(fixedOutcome).toMatchObject({ matched: true, matchedGroup: 'sku:mug' });
});

it('Finding 3a (Unfixed Round 1 Finding 2, UNDO-ROUNDTRIP): "make #1 warmer" -> "make #2 darker" on an unskipped non-draftable tile (#2 isReferenceSource / scene-photo) logs dead words on #2, so "undo that" sends zero reply and fails to undo #1 warmer', async () => {
  useLibraryStore.setState({ projects: [makeProject(2)], hubProjectId: 'project' });
  storage.composite = id => opaqueOf(id === 'tile-1' ? 120 : 150);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('match these to the second photo', 2)));
  const baselineWarmth = hook.result.current.view.tiles[0]!.warmthScore;
  expect(hook.result.current.view.tiles[1]!.isReferenceSource).toBe(true);

  await send(hook, 'make #1 warmer');
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(baselineWarmth!);

  const noOpReply = await send(hook, 'make #2 darker');
  expect(noOpReply).toEqual([COPY.replyNoAdjustments]);

  const undoReply = await send(hook, 'undo that');
  expect(undoReply.length).toBeGreaterThan(0);
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBeCloseTo(baselineWarmth!, 6);
});

it('Finding 3b (Unfixed Round 1 Findings 2 & 3, UNDO-ROUNDTRIP): numbered words on an auto-skipped portrait un-skip #2 and break "undo that" (zero reply, skipped not restored), and whole-set words on [draft, choose-product] swallow "undo that" with zero reply', async () => {
  const { alpha } = productOnPlainBackdrop(120, false);
  useLibraryStore.setState({ projects: [makeProject(2)], hubProjectId: 'project' });
  const busyPortrait = Uint8Array.from({ length: 1600 }, (_, i) => {
    if (i % 4 === 3) return 255;
    const px = Math.floor(i / 4);
    const x = px % 20;
    const y = Math.floor(px / 20);
    return (x + y) % 2 === 0 ? ((i % 4) * 70 + 20) : (240 - (i % 4) * 60);
  });
  storage.composite = id => (id === 'tile-1' ? productOnPlainBackdrop(120, true).rgba : busyPortrait);
  segmentation.face = docId => (docId === 'photo-2' ? FACE : null);
  segmentation.cutout = () => null;

  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('put every product on white', 2)));
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'ready', skipped: true, note: COPY.noteSkippedPortrait });

  const adjustReply = await send(hook, 'make #2 warmer');
  const skippedAfterWords = hook.result.current.view.tiles[1]!.skipped;
  const undoReply = await send(hook, 'undo that');
  const skippedAfterUndo = hook.result.current.view.tiles[1]!.skipped;
  hook.unmount();

  segmentation.face = docId => (docId === 'photo-2' ? CHOOSABLE_FACE : null);
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' });
  storage.composite = id => productOnPlainBackdrop(120, id === 'tile-1').rgba;
  const hook2 = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook2.result.current.startSetDraft(request('put every product on white', 2)));
  expect(hook2.result.current.view.tiles[1]!.subjectReview).toBe('choose-product');
  await send(hook2, 'make them all warmer');
  await send(hook2, 'skip #1');
  const chooseUndoReply = await send(hook2, 'undo that');

  expect({
    adjustReply,
    skippedAfterWords,
    hasUndoReply: undoReply.length > 0,
    skippedAfterUndo,
    hasChooseUndoReply: chooseUndoReply.length > 0,
  }).toEqual({
    adjustReply: [COPY.replyNoAdjustments],
    skippedAfterWords: true,
    hasUndoReply: true,
    skippedAfterUndo: true,
    hasChooseUndoReply: true,
  });
});

it('Finding 3c (UNDO-ROUNDTRIP: includedTileNote returns tile.note === "Skipped" on a skipped ready engineDraft): skipping and re-including an engine draft leaves the ready checked tile permanently labelled "Skipped"', async () => {
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  const { first, second } = twoTabs();
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => baseStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async req =>
      req.layerProgram?.mode === 'review'
        ? generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Ready to keep' })
        : generalImageTestTurn(req, {
            kind: 'layer-program-plan',
            intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
            queries: [],
            pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
            reframe: null,
            post: [],
            summary: 'Ready to keep',
          })),
    experiment: vi.fn(async () => ({
      kind: 'candidate' as const,
      pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' },
      report: { summary: 'Ready to keep', measurements: {} },
    })),
    imageEdit: vi.fn(async () => { throw new Error('unexpected'); }),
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
  generalImageConnection.paired(baseStatus);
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

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('replace the background in all open photos with a beach', 2, true)));
  await act(() => hook.result.current.startEngine(askSetEngineConsentKey(setup, baseStatus)));
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.afterUrl).toBeTruthy());
  const readyDraft = hook.result.current.view.tiles[0]!;
  act(() => hook.result.current.markEnginePreviewPresented('tab-1', readyDraft.afterUrl!, readyDraft.enginePreviewCandidateId!));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready', checked: true, note: 'Ready to keep' });

  act(() => hook.result.current.toggleSkipTile('tab-1'));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ skipped: true, note: COPY.noteSkippedManual });
  act(() => hook.result.current.toggleSkipTile('tab-1'));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ skipped: false, checked: true, note: 'Ready to keep' });
});
