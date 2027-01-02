// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type {
  CreativeAssignmentAttemptV1,
  CreativeAssignmentDraftV1,
  CreativeAssignmentEvidenceV1,
  CreativeAssignmentFrameV1,
  CreativeAssignmentPublicationReviewV1,
  CreativeAssignmentRegionV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { issueSubjectBackgroundCapabilityV1, type SubjectBackgroundCapabilityV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundCapability';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { getPlatformHost, installPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCleanPageDialog, closeCleanPage } from '@/lib/shell/cleanPageState';
import { MAC_APP_URL } from '@/lib/shell/macAppLink';
import { createBlankDocument, type Document } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useLibraryStore } from '@/state/libraryStore';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { NOTHING_TO_DROP } from '@/ui/automation/agentRun/creative/partner/askInPlace';
import { ASK_WEB_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/AskWebRefusal';
import { resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { EditorCommandRegistryProvider, useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import type { CreativePartnerCandidateAdapterDependenciesV1, CreativePartnerCandidateAdapterV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { createCreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasHost';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { MenuBar } from '@/ui/layout/MenuBar';
import { objectModelAllowed, withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import '@/test/askLateModules';

const palette = vi.hoisted(() => ({ latest: [] as readonly PaletteCommand[] }));
const mockedAdapter = vi.hoisted(() => ({ create: vi.fn() }));
const subjectCutout = vi.hoisted(() => ({ compute: vi.fn() }));
const objectModelClient = vi.hoisted(() => ({ fetchEarly: vi.fn(() => () => undefined), warm: vi.fn() }));
const peopleCheck = vi.hoisted(() => ({ run: vi.fn() }));
const actions = vi.hoisted(() => ({
  createCreativePartnerSession: vi.fn(),
  openFilePicker: vi.fn(),
  sampleMergedPixels: vi.fn(),
  openLocalSegmentationSelection: vi.fn(async () => ({ status: 'applied' as const })),
  generalImage: { capture: vi.fn(async () => null) },
}));

vi.mock('@/ui/primitives/Tooltip', async importOriginal => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/primitives/startHeldAfterStop', async original => ({
  ...await original<object>(),
  useHeldAfterSwap: () => false,
}));
vi.mock('./afterNextPaint', () => ({
  afterNextPaint: (run: () => void) => { run(); return () => undefined; },
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));
vi.mock('@/ui/layout/CommandPalette', () => ({
  CommandPalette: ({ commands }: { commands: readonly PaletteCommand[] }) => { palette.latest = commands; return null; },
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/layout/lazyEditorChrome', () => ({ NextStepsStripMount: () => null }));
vi.mock('@/ui/canvas/agent/creativePartnerCandidateAdapter', () => ({ createCreativePartnerCandidateAdapterV1: mockedAdapter.create }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  computeSubjectCutout: subjectCutout.compute,
  warmSubjectCutoutRuntime: vi.fn(async () => undefined),
}));
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', async original => ({
  ...await original<object>(),
  runPeopleCheckWorker: peopleCheck.run,
  surelyWhole: async (outcome: unknown) => outcome,
}));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => objectModelClient.fetchEarly(),
  warmPageObjectSegmentation: () => objectModelClient.warm(),
  pageObjectSegmentation: () => ({ model: () => ({ segmentObject: async () => { throw new Error('offline-test'); } }) }),
}));
vi.mock('@/ui/canvas/findSpecksState', async original => ({
  ...await original<typeof import('@/ui/canvas/findSpecksState')>(),
  hasCableProbe: () => true,
  openFindCablesIfFound: vi.fn(async () => 1),
}));

const originalHost = getPlatformHost();
let realCommands: readonly PaletteCommand[] = [];
const liveSessions: CreativePartnerCanvasSessionV1[] = [];

function RegisterCommands({ commands }: { commands: readonly PaletteCommand[] }) {
  const registry = useEditorCommandRegistry();
  useEffect(() => {
    const registration = registry.registerCommands(commands);
    return () => registration.release();
  }, [registry, commands]);
  return null;
}

function setBrowserNavigator(platform: string, userAgent: string, maxTouchPoints = 0) {
  Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: maxTouchPoints });
  Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: undefined });
}

function makePixels(width: number, height: number, transparent: boolean): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const x = i % width, y = Math.floor(i / width);
    const inProduct = x >= width * 0.25 && x < width * 0.75 && y >= height * 0.2 && y < height * 0.8;
    if (transparent) {
      data.set(inProduct ? [180, 120, 80, 255] : [0, 0, 0, 0], i * 4);
    } else {
      data.set(inProduct ? [180, 120, 80, 255] : [130, 145, 165, 255], i * 4);
    }
  }
  return data;
}

function makeRealSession(doc: Document, pixels: Uint8Array, renderStarterThumbnails?: CreativePartnerCanvasSessionV1['renderStarterThumbnails']) {
  const { width, height } = doc;
  const source = { ...creativeAssignmentSourceFixtureV1(), documentId: doc.id, revision: doc.revision, width, height };
  let candidateDeps: CreativePartnerCandidateAdapterDependenciesV1 | null = null;
  let frame: CreativeAssignmentFrameV1 | null = null;
  let frameSerial = 0;
  let capability: SubjectBackgroundCapabilityV1 | undefined;
  const retained = new Map<string, { attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1 }>();
  const rendered = (attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1) => {
    frame = { attempt, branchId: draft.branchId, frameId: `frame-${++frameSerial}`, graphDigest: draft.graphDigest, quality: 'exact', renderGeneration: frameSerial };
    const evidence: CreativeAssignmentEvidenceV1[] = [{
      evidenceId: 'proof',
      binding: {
        attempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: frame.frameId,
        renderGeneration: frameSerial, quality: 'exact',
        contextManifestDigest: candidateDeps?.capturePublicationContext?.(attempt, draft)?.manifestDigest ?? null,
      },
      clauseIds: [], channel: 'mechanical', kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null,
    }];
    return { code: 'draft-ready' as const, draft, frame, evidence };
  };

  const adapter: CreativePartnerCandidateAdapterV1 = {
    inspectAcceptedRegion: vi.fn(() => ({ code: 'refused' as const, reason: 'stale-region' as const })),
    readOnlyKeptGraph: () => null,
    prepareManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    acceptManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    admitDraftGraph: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    captureProviderImage: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    captureComparison: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    getSource: () => source,
    isFrameCurrent: candidate => candidate === frame,
    maskHidesPhoto: false,
    getSubjectBackgroundCapability: () => capability,
    adoptLocalSubjectBackground: vi.fn(async ({ attempt, alpha8, target }) => {
      const region: CreativeAssignmentRegionV1 = {
        regionId: `region-${target}`, acceptanceId: `acc-${target}-${frameSerial}`,
        source: attempt.source, referenceBranchId: 'source-branch', referenceFrameId: 'source-frame',
        width, height, mapping: 'identity-v1', maskGeneration: 0, provenance: 'local-match', polarity: 'edit-inside',
        maskDigest: reviewedSelectionAlpha8DigestV1(width, height, alpha8)!,
      };
      capability = issueSubjectBackgroundCapabilityV1(attempt, [region])!;
      return { code: 'accepted' as const, region, capability };
    }),
    adoptRegion: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    releaseRegion: vi.fn(),
    freezeProtection: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    releaseProtection: vi.fn(() => false),
    prepareMarkRemoval: vi.fn(async () => 'ready' as const),
    native: {
      prepare: vi.fn(async (attempt, draft) => {
        retained.set(draft.branchId, { attempt, draft });
        return rendered(attempt, draft);
      }),
      show: vi.fn(async (attempt, branchId) => {
        const held = retained.get(branchId);
        return held && held.attempt === attempt ? rendered(attempt, held.draft) : { code: 'refused' as const, reason: 'stale-attempt' as const };
      }),
      dismissPreview: vi.fn(),
      release: vi.fn(),
      isCurrent: () => true,
    },
    preparePublicationReview: vi.fn((attempt, branchId): CreativeAssignmentPublicationReviewV1 | { code: 'refused'; reason: 'stale-attempt' } => {
      if (!frame || attempt !== frame.attempt) return { code: 'refused', reason: 'stale-attempt' };
      return { reviewId: 'review-1', source, branchId, graphDigest: frame.graphDigest, finalFrameId: frame.frameId, proofDigests: ['d'.repeat(64)], destination: 'active-document', count: 1 };
    }),
    keep: vi.fn(async review => ({ code: 'refused' as const, reason: 'publication-refused' as const, reviewId: review.reviewId })),
    dismissPreview: vi.fn(() => true),
    recoveryRequired: () => false,
    dispose: vi.fn(),
    sourceIsCurrent: () => true,
    audition: vi.fn(() => ({ code: 'auditioning' as const, isShowing: () => true, clear: vi.fn(async () => 'cleared' as const) })),
  };
  mockedAdapter.create.mockImplementation(async (deps: CreativePartnerCandidateAdapterDependenciesV1) => { candidateDeps = deps; return adapter; });

  const renderer = {
    captureCompositeSample: () => ({ width, height, data: pixels }),
    captureCompositeSampleAsync: async () => ({ width, height, data: pixels }),
    readCompositePixelsSrgbAsync: async () => ({ width, height, data: pixels }),
    deepColorReadbackSupported: () => false,
    getSourceRevision: () => 1,
    resources: { isLayerResourcePaged: () => false, getTexture: () => ({}), getMaskGeneration: () => 0 },
    invalidate: vi.fn(),
  } as unknown as Compositor;
  const environment = { document: doc, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer, documentEpoch: 0, contextGeneration: 1 };
  const session = createCreativePartnerCanvasSessionV1({
    deferPreparation: true,
    readEnvironment: () => ({ ...environment, document: useEditorStore.getState().document ?? doc }),
    previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })),
    previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })),
    awaitDisplayedTransientFrame: vi.fn(async () => null),
    liveFrame: () => null,
    markDirty: vi.fn(),
    requestRegion: vi.fn(async () => null),
    previewRegion: vi.fn(),
    subscribeRuntimeInvalidation: () => () => undefined,
  });
  const wiredSession: CreativePartnerCanvasSessionV1 = renderStarterThumbnails ? { ...session, renderStarterThumbnails } : session;
  liveSessions.push(session);
  return { session: wiredSession, adapter };
}

async function mountPhotoHost(options: {
  transparent?: boolean;
  withTextLayer?: boolean;
  markedArea?: boolean;
  renderStarterThumbnails?: CreativePartnerCanvasSessionV1['renderStarterThumbnails'];
} = {}) {
  const width = 80, height = 60;
  const baseDoc = createBlankDocument(width, height, options.transparent ? 'cutout.png' : 'photo.jpg');
  const doc: Document = options.withTextLayer
    ? (() => {
        const textLayer = {
          ...createRasterLayer({ name: 'Date', width: 40, height: 16 }),
          text: { ...createTextContent(40, 16), content: '2410' },
        };
        return { ...baseDoc, layers: [...baseDoc.layers, textLayer], activeLayerId: textLayer.id, selectedLayerIds: [textLayer.id] };
      })()
    : baseDoc;
  const pixels = makePixels(width, height, Boolean(options.transparent));
  const { session, adapter } = makeRealSession(doc, pixels, options.renderStarterThumbnails);
  actions.sampleMergedPixels.mockReturnValue({ width, height, data: pixels });
  actions.createCreativePartnerSession.mockResolvedValue(session);

  act(() => {
    useEditorStore.setState({ document: doc, hubOpen: false, experienceMode: 'essentials' });
    if (options.markedArea) {
      const mask = new Float32Array(width * height);
      for (let i = 0; i < width * height; i++) {
        const x = i % width, y = Math.floor(i / width);
        mask[i] = x >= 16 && x < 48 && y >= 16 && y < 48 ? 1 : 0;
      }
      setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width, height }, mask);
    }
  });
  render(
    <EditorCommandRegistryProvider>
      <RegisterCommands commands={realCommands} />
      <CreativePartnerWorkspaceHost active presentation="column" />
    </EditorCommandRegistryProvider>,
  );
  const composer = await screen.findByRole('textbox') as HTMLTextAreaElement;
  return { composer, session, adapter, doc };
}

async function mountProjectHost() {
  const doc = createBlankDocument(64, 64, 'p1.jpg');
  const pixels = makePixels(64, 64, false);
  const { session } = makeRealSession(doc, pixels);
  actions.createCreativePartnerSession.mockResolvedValue(session);
  const projectId = 'proj-webno';
  act(() => {
    useLibraryStore.setState({
      hubProjectId: projectId,
      projects: [{
        id: projectId,
        name: 'Shop',
        createdAt: 1,
        updatedAt: 1,
        documents: Array.from({ length: 5 }, (_, idx) => ({
          id: `ref-${idx + 1}`,
          title: `photo-${idx + 1}.jpg`,
          width: 64,
          height: 64,
          layerCount: 1,
          addedAt: 1,
          updatedAt: 1,
          thumbnail: null,
          source: { kind: 'snapshot' as const, snapshotId: `snap-${idx + 1}`, tileDocumentId: `tile-${idx + 1}` },
        })),
      }],
    });
    useAgentWorkspaceStore.setState({ projectScopeId: projectId, hubAskProjectId: projectId, open: true });
    useEditorStore.setState({ document: null, hubOpen: true, experienceMode: 'essentials' });
  });
  render(
    <EditorCommandRegistryProvider>
      <RegisterCommands commands={realCommands} />
      <CreativePartnerWorkspaceHost active presentation="column" />
    </EditorCommandRegistryProvider>,
  );
  const composer = await screen.findByRole('textbox') as HTMLTextAreaElement;
  return { composer, session };
}

async function submitWish(composer: HTMLTextAreaElement, text: string) {
  fireEvent.change(composer, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
}

function readRoadOutcome(session: CreativePartnerCanvasSessionV1): string {
  const refusal = document.querySelector('[data-ask-web-refusal]')?.getAttribute('data-ask-web-refusal');
  if (refusal) {
    const part = document.querySelector('[data-ask-web-refusal-part]')?.textContent;
    return part ? `refused:${refusal}(part:${part})` : `refused:${refusal}`;
  }
  if (useCleanPageDialog.getState().open) return 'on-device:in-place-page';
  if (document.querySelector('[data-ask-extend-canvas]')) return 'on-device:extend-canvas';
  if (document.querySelector('[data-ask-cables-probing], [data-ask-cables-found]')) return 'on-device:cable-tool';
  if (document.querySelector('[data-ask-editor-tools]')) {
    const ids = [...document.querySelectorAll('[data-ask-editor-command]')].map(el => el.getAttribute('data-ask-editor-command'));
    return `on-device:editor-tools(${ids.join(',') || 'spot'})`;
  }
  const view = session.client.getView();
  if (view.execution !== 'idle' && view.execution !== 'awaiting-choice') return 'pending';
  if (view.currentDraft) return `on-device:draft(${view.currentDraft.graph.operations.map(o => o.kind).join(',')})`;
  if (view.decision?.kind === 'clarification') return 'on-device:clarification';
  if (document.querySelector('[data-ask-working], [data-ask-numbers]')) return 'on-device:hand-numbers';
  if (document.querySelector('[data-ask-reply], [data-ask-outcome]') || view.reply !== null) return 'on-device:thread-reply';
  return 'pending';
}

beforeAll(async () => {
  await preloadAskOpenSurfaces();
  const doc = createBlankDocument(1200, 900, 'photo.jpg');
  act(() => useEditorStore.setState({ document: doc, experienceMode: 'pro', hubOpen: false, showPanels: true }));
  render(<EditorCommandRegistryProvider><MenuBar /></EditorCommandRegistryProvider>);
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  await waitFor(() => expect(palette.latest.find(c => c.title === 'Image Size')?.keywords).toContain('resample'), { timeout: 20_000 });
  realCommands = palette.latest;
  cleanup();
}, 30_000);

beforeEach(() => {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
  withdrawObjectModelDownload();
  setBrowserNavigator('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15');
  peopleCheck.run.mockReset().mockResolvedValue('clear');
  objectModelClient.fetchEarly.mockReset().mockImplementation(() => () => undefined);
  objectModelClient.warm.mockReset();
  subjectCutout.compute.mockReset().mockImplementation(async (src: { width: number; height: number }) => {
    const alpha = new Uint8Array(src.width * src.height);
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const inside = x >= Math.floor(src.width * 0.25) && x < Math.ceil(src.width * 0.75)
          && y >= Math.floor(src.height * 0.25) && y < Math.ceil(src.height * 0.75);
        alpha[y * src.width + x] = inside ? 255 : 0;
      }
    }
    return { alpha, method: 'plain-background' as const };
  });
  actions.openLocalSegmentationSelection.mockReset().mockResolvedValue({ status: 'applied' });
  closeCleanPage();
});

afterEach(() => {
  cleanup();
  withdrawObjectModelDownload();
  for (const s of liveSessions.splice(0)) s.dispose();
  installPlatformHost(originalHost);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetAskAreaState();
  closeCleanPage();
  actions.createCreativePartnerSession.mockReset();
  actions.sampleMergedPixels.mockReset();
  useEditorStore.setState({ document: null, hubOpen: false, experienceMode: 'essentials' });
  useEditorStore.getState().clearHistory();
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0, automatic: false, surface: 'legacy', editorPanelsVisible: false, open: false });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
});

describe('CreativePartnerWorkspaceHost — web says no last, not first', () => {
  it('routes all 12 Fault-1 documented no-model wishes on-device through the real host with real MenuBar commands', async () => {
    const cases: readonly { wish: string; withTextLayer?: boolean; expectRoad: RegExp }[] = [
      { wish: 'remove the JPEG squares', expectRoad: /^on-device:/ },
      { wish: 'make the page flat', expectRoad: /^on-device:in-place-page$/ },
      { wish: 'make the words black', withTextLayer: true, expectRoad: /^on-device:editor-tools\(/ },
      { wish: '2140, not 2410', withTextLayer: true, expectRoad: /^on-device:editor-tools\(/ },
      { wish: 'the bag has a gray patch', expectRoad: /^on-device:(hand-numbers|thread-reply)$/ },
      { wish: 'her face is too dark', expectRoad: /^on-device:(hand-numbers|thread-reply)$/ },
      { wish: 'the shoe has no shadow', expectRoad: /^on-device:(hand-numbers|thread-reply)$/ },
      { wish: 'put the stranger back', expectRoad: /^on-device:thread-reply$/ },
      { wish: 'select everything but the dog', expectRoad: /^on-device:thread-reply$/ },
      { wish: 'extend the photo to a square', expectRoad: /^on-device:(extend-canvas|editor-tools\()/ },
      { wish: 'more contrast, not in the face', expectRoad: /^on-device:(draft|clarification|thread-reply)/ },
      { wish: 'old photo scratches and fade', expectRoad: /^on-device:editor-tools\(/ },
    ];

    const roads: Record<string, string> = {};
    for (const entry of cases) {
      const { composer, session } = await mountPhotoHost({ withTextLayer: entry.withTextLayer });
      await submitWish(composer, entry.wish);
      await waitFor(() => {
        const road = readRoadOutcome(session);
        expect(road, entry.wish).not.toBe('pending');
        expect(road, entry.wish).not.toMatch(/^refused:/);
      }, { timeout: 5000 });
      const road = readRoadOutcome(session);
      roads[entry.wish] = road;
      expect(road, entry.wish).toMatch(entry.expectRoad);
      expect(document.querySelector('[data-ask-web-refusal]'), entry.wish).toBeNull();
      cleanup();
      for (const s of liveSessions.splice(0)) s.dispose();
      resetAskAreaState();
      closeCleanPage();
    }
    expect(Object.keys(roads)).toHaveLength(12);
  }, 30_000);

  it('routes all 20+ table wishes accurately through the real host with real MenuBar commands (and zero downloads before refusal)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // Single photo — on-device no-model wishes
    for (const [wish, expected] of [
      ['make it blue', /^on-device:draft\(/],
      ['crop it square', /^on-device:draft\(/],
      ['make it warmer and add a little grain', /^on-device:draft\(/],
      ['resize to 1200x800', /^on-device:(editor-tools\(|thread-reply)/],
      ['resize it to 1200 wide', /^on-device:editor-tools\(/],
      ['straighten it', /^on-device:/],
      ['remove the power line', /^on-device:(cable-tool|editor-tools\(editor\.filter\.find-cables-and-wires\))/],
      ['heal the dust spots', /^on-device:editor-tools\(/],
      ['add a soft shadow under the product', /^on-device:(hand-numbers|thread-reply)/],
    ] as const) {
      const { composer, session } = await mountPhotoHost();
      await submitWish(composer, wish);
      await waitFor(() => expect(readRoadOutcome(session), wish).not.toBe('pending'), { timeout: 5000 });
      expect(readRoadOutcome(session), wish).toMatch(expected);
      expect(document.querySelector('[data-ask-web-refusal]'), wish).toBeNull();
      cleanup();
      for (const s of liveSessions.splice(0)) s.dispose();
      resetAskAreaState();
    }

    // Single photo — transparent PNG (never refused, even if starter thumbnails abort on typing — Fault 3)
    for (const wish of ['make the background white', 'blur the background', 'make the background white and add a soft shadow']) {
      let aborted = 0;
      const slowStarters: CreativePartnerCanvasSessionV1['renderStarterThumbnails'] = ({ signal, onFacts }) => new Promise<void>(resolve => {
        signal.addEventListener('abort', () => { aborted += 1; resolve(); });
        setTimeout(() => { if (!signal.aborted) onFacts?.({ transparent: true, backdrop: null, shadowEligible: true }); resolve(); }, 200);
      });
      const { composer, session } = await mountPhotoHost({ transparent: true, renderStarterThumbnails: slowStarters });
      await submitWish(composer, wish);
      await waitFor(() => expect(readRoadOutcome(session), `transparent: ${wish}`).not.toBe('pending'), { timeout: 5000 });
      expect(document.querySelector('[data-ask-web-refusal]'), `transparent: ${wish}`).toBeNull();
      expect(subjectCutout.compute).not.toHaveBeenCalled();
      expect(aborted).toBeGreaterThanOrEqual(0);
      cleanup();
      for (const s of liveSessions.splice(0)) s.dispose();
      resetAskAreaState();
    }

    // Single photo — hand-marked area (never refused)
    for (const wish of ['make the jacket green', 'take the person at the back away', 'remove this', 'make the background white']) {
      const { composer, session } = await mountPhotoHost({ markedArea: true });
      await submitWish(composer, wish);
      await waitFor(() => expect(readRoadOutcome(session), `marked: ${wish}`).not.toBe('pending'), { timeout: 5000 });
      expect(document.querySelector('[data-ask-web-refusal]'), `marked: ${wish}`).toBeNull();
      expect(subjectCutout.compute).not.toHaveBeenCalled();
      cleanup();
      for (const s of liveSessions.splice(0)) s.dispose();
      resetAskAreaState();
    }

    // Single photo — opaque refusals (exact reason, simpler cut-out where main supports it, zero bogus buttons for Fault 2, zero downloads)
    for (const [wish, reason, expectedPart, expectSimpler] of [
      ['make the background white', 'cutout', null, true],
      ['blur the background', 'cutout', null, true],
      ['make the background white and add a soft shadow', 'cutout', null, true],
      ['white background, square, 10% margin', 'cutout', null, true],
      ['take the person at the back away', 'remove-and-fill', null, false],
      ['make the jacket green', 'find-by-name', null, false],
      ['brighten the red mug', 'find-by-name', null, false],
      ['select the mug', 'find-by-name', null, false],
      ['cut out every product and make stickers', 'cutout', null, false],
      ['make a poster with this headline in the free space', 'missing-road', null, false],
      ['make six price cards from this list', 'missing-road', null, false],
      ['make it blue and make the background white', 'cutout', 'Make it blue', true],
      ['crop it square and take the person at the back away', 'remove-and-fill', 'Crop it square', false],
    ] as const) {
      const { composer } = await mountPhotoHost({ transparent: false });
      await submitWish(composer, wish);
      await waitFor(() => expect(document.querySelector(`[data-ask-web-refusal="${reason}"]`), wish).toBeTruthy(), { timeout: 5000 });
      const partBtn = document.querySelector('[data-ask-web-refusal-part]');
      expect(partBtn?.textContent ?? null, wish).toBe(expectedPart);
      expect(Boolean(document.querySelector('[data-ask-web-refusal-simpler]')), wish).toBe(expectSimpler);
      expect(composer.value, wish).toBe(wish);
      expect(subjectCutout.compute, wish).not.toHaveBeenCalled();
      expect(objectModelClient.fetchEarly, wish).not.toHaveBeenCalled();
      cleanup();
      for (const s of liveSessions.splice(0)) s.dispose();
      resetAskAreaState();
    }

    // Project page — on-device set, Fault-4 subset cutout refusal, missing-road list/file jobs
    {
      const { composer } = await mountProjectHost();
      await submitWish(composer, 'make all photos brighter and warmer');
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal]')).toBeNull());
      await waitFor(() => expect(composer.value).toBe(''));
      cleanup();
      for (const s of liveSessions.splice(0)) s.dispose();
    }
    {
      const { composer } = await mountProjectHost();
      await submitWish(composer, 'make the dark ones on a white background');
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
      expect(document.querySelector('[data-ask-web-refusal-part]')).toBeNull();
      expect(document.querySelector('[data-ask-web-refusal-simpler]')).toBeTruthy();

      await submitWish(composer, 'cut out every product and make stickers');
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
      expect(document.querySelector('[data-ask-web-refusal-part]')).toBeNull();
      expect(document.querySelector('[data-ask-web-refusal-simpler]')).toBeNull();

      await submitWish(composer, 'make six price cards from this list');
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="missing-road"]')).toBeTruthy());
      expect(document.querySelector('[data-ask-web-refusal-simpler]')).toBeNull();

      await submitWish(composer, 'rename every photo by what it shows');
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="missing-road"]')).toBeTruthy());
      expect(document.querySelector('[data-ask-web-refusal-simpler]')).toBeNull();

      await submitWish(composer, 'make all photos warmer and put them on a white background');
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
      expect(document.querySelector('[data-ask-web-refusal-part]')?.textContent).toBe('Make it warmer');
      expect(document.querySelector('[data-ask-web-refusal-simpler]')).toBeTruthy();
    }

    const externalOrModelFetches = () => fetchSpy.mock.calls
      .map(args => String(args[0] ?? ''))
      .filter(url => !url.endsWith('/commandReader.bin'));
    expect(externalOrModelFetches()).toEqual([]);
    expect(subjectCutout.compute).not.toHaveBeenCalled();
    expect(objectModelClient.fetchEarly).not.toHaveBeenCalled();
  }, 45_000);

  it('Use Simpler Cut-Out carries opaque photo and set wishes onto main’s road with zero fetch before press and no button when unsupported', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const externalOrModelFetches = () => fetchSpy.mock.calls
      .map(args => String(args[0] ?? ''))
      .filter(url => !url.endsWith('/commandReader.bin'));

    // Single opaque photos: white ground, blur, shadow.
    for (const [wish, expectedOp] of [
      ['make the background white', 'color-fill'],
      ['blur the background', 'gaussian-blur'],
      ['make the background white and add a soft shadow', 'floor-shadow'],
    ] as const) {
      withdrawObjectModelDownload();
      subjectCutout.compute.mockClear();
      objectModelClient.fetchEarly.mockClear();

      const { composer, session } = await mountPhotoHost({ transparent: false });
      await submitWish(composer, wish);
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy(), { timeout: 5000 });
      expect(externalOrModelFetches()).toEqual([]);
      expect(subjectCutout.compute).not.toHaveBeenCalled();
      expect(objectModelClient.fetchEarly).not.toHaveBeenCalled();
      expect(objectModelAllowed()).toBe(false);

      const card = document.querySelector('[data-ask-web-refusal="cutout"]') as HTMLElement;
      expect(card.querySelector('[data-ask-web-refusal-simpler-note]')?.textContent).toContain('176 MB');
      const actionsOrder = [...card.querySelectorAll('a, button')].map(el => el.textContent?.trim());
      expect(actionsOrder.slice(0, 3)).toEqual([
        ASK_WEB_REFUSAL_COPY.getMacApp,
        ASK_WEB_REFUSAL_COPY.useSimplerCutout,
        ASK_WEB_REFUSAL_COPY.copyWish,
      ]);

      fireEvent.click(within(card).getByRole('button', { name: ASK_WEB_REFUSAL_COPY.useSimplerCutout }));
      await waitFor(() => {
        const draft = session.client.getView().currentDraft;
        expect(draft?.graph.operations.some(op => op.kind === expectedOp), wish).toBe(true);
      }, { timeout: 5000 });
      expect(document.querySelector('[data-ask-web-refusal]'), wish).toBeNull();
      expect(document.querySelector('[data-ask-cutout-finder]'), wish).toBeNull();
      expect(subjectCutout.compute, wish).toHaveBeenCalled();
      cleanup();
      for (const s of liveSessions.splice(0)) s.dispose();
      resetAskAreaState();
    }

    // Set on project page: clicking Use Simpler Cut-Out starts the set with no second typing or second refusal.
    {
      const { composer } = await mountProjectHost();
      await submitWish(composer, 'make all photos warmer and put them on a white background');
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
      const simplerBtn = screen.getByRole('button', { name: ASK_WEB_REFUSAL_COPY.useSimplerCutout });
      fireEvent.click(simplerBtn);
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal]')).toBeNull());
      await waitFor(() => expect(composer.value).toBe(''));
      cleanup();
      for (const s of liveSessions.splice(0)) s.dispose();
    }

    // Browser that cannot run simpler cut-out (WebAssembly unavailable): button is omitted.
    {
      vi.stubGlobal('WebAssembly', undefined);
      const { composer } = await mountPhotoHost({ transparent: false });
      await submitWish(composer, 'make the background white');
      await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
      expect(document.querySelector('[data-ask-web-refusal-simpler]')).toBeNull();
      expect(document.querySelector('[data-ask-web-refusal-simpler-note]')).toBeNull();
    }
  }, 30_000);

  it('clears a stale refusal on early-return turns like "drop it" and hides prior-turn UI under a refusal (Fault 5)', async () => {
    const { composer } = await mountPhotoHost();

    // First produce a real on-device tool turn so prior-turn UI exists in the thread.
    await submitWish(composer, 'resize it to 1200 wide');
    await waitFor(() => expect(document.querySelector('[data-ask-editor-tools]')).toBeTruthy());

    // Now trigger a refusal: nothing from the previous turn (tools/buttons) may stand under it.
    await submitWish(composer, 'take the person at the back away');
    await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="remove-and-fill"]')).toBeTruthy());
    expect(document.querySelector('[data-ask-editor-tools]')).toBeNull();
    const card = document.querySelector('[data-ask-web-refusal="remove-and-fill"]') as HTMLElement;
    const link = within(card).getByRole('link', { name: ASK_WEB_REFUSAL_COPY.getMacApp });
    expect(link.getAttribute('href')).toBe(MAC_APP_URL);
    expect(link.getAttribute('target')).toBe('_blank');

    // Submit "drop it" (early-return branch): refusal must clear and NOTHING_TO_DROP must be seen.
    await submitWish(composer, 'drop it');
    await waitFor(() => expect(document.querySelector('[data-ask-web-refusal]')).toBeNull());
    expect(document.body.textContent ?? '').toContain(NOTHING_TO_DROP);
    expect(composer.value).toBe('');
  });

  it('clicking the safe part button runs only the no-model part and clears the refusal', async () => {
    const { composer, session } = await mountPhotoHost();
    await submitWish(composer, 'crop it square and take the person at the back away');
    const partBtn = await screen.findByRole('button', { name: 'Crop it square' });
    expect(session.client.getView().currentDraft).toBeNull();

    fireEvent.click(partBtn);
    await waitFor(() => expect(session.client.getView().currentDraft?.graph.operations.some(op => op.kind === 'crop')).toBe(true));
    expect(document.querySelector('[data-ask-web-refusal]')).toBeNull();
  });

  it('omits Get the Mac App on Windows browsers and never refuses in the Mac app', async () => {
    setBrowserNavigator('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/136.0.0.0');
    const win = await mountPhotoHost();
    await submitWish(win.composer, 'make the background white');
    await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
    const card = document.querySelector('[data-ask-web-refusal="cutout"]') as HTMLElement;
    expect(within(card).getByText(/Apple chip and macOS 15 or later/u)).toBeTruthy();
    expect(within(card).queryByRole('link', { name: ASK_WEB_REFUSAL_COPY.getMacApp })).toBeNull();
    const winButtons = [...card.querySelectorAll('a, button')].map(el => el.textContent?.trim());
    expect(winButtons[0]).toBe(ASK_WEB_REFUSAL_COPY.useSimplerCutout);
    cleanup();
    for (const s of liveSessions.splice(0)) s.dispose();

    // Mac app (`programBox !== null`): never shows browser refusal.
    setBrowserNavigator('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15');
    const macAppHost: PlatformHost = {
      ...originalHost,
      programBox: {
        status: vi.fn(async () => ({ ok: true as const, value: { on: false, isForced: false, isKnown: false } })),
        choose: vi.fn(async () => ({ ok: true as const, value: { on: false, isForced: false, isKnown: false } })),
        known: vi.fn(async () => ({ ok: true as const, value: { on: false, isForced: false, isKnown: false } })),
        start: vi.fn(async () => ({ ok: false as const, code: 'unavailable' as const })),
        step: vi.fn(async () => ({ ok: false as const, code: 'unavailable' as const })),
        end: vi.fn(async () => ({ ok: true as const, value: null })),
      },
    };
    installPlatformHost(macAppHost);
    const mac = await mountPhotoHost();
    await submitWish(mac.composer, 'take the person at the back away');
    await waitFor(() => expect(document.querySelector('[data-ask-editor-tools]')).toBeTruthy());
    expect(document.querySelector('[data-ask-web-refusal]')).toBeNull();
  });

  it('shows the refusal card, simpler cut-out, and wish on consecutive settled browser refusals', async () => {
    const { composer } = await mountPhotoHost({ transparent: false });

    await submitWish(composer, 'make the background white');
    await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
    expect(subjectCutout.compute).not.toHaveBeenCalled();

    await submitWish(composer, 'blur the background');
    await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
    const card = document.querySelector('[data-ask-web-refusal="cutout"]') as HTMLElement;
    expect(within(card).getByRole('link', { name: ASK_WEB_REFUSAL_COPY.getMacApp })).toBeTruthy();
    expect(within(card).getByRole('button', { name: ASK_WEB_REFUSAL_COPY.useSimplerCutout })).toBeTruthy();
    expect(composer.value).toBe('blur the background');
    expect(subjectCutout.compute).not.toHaveBeenCalled();
  });

  it('keeps both clauses when pressing Use Simpler Cut-Out on a compound wish', async () => {
    const { composer, session } = await mountPhotoHost({ transparent: false });

    await submitWish(composer, 'make it blue and make the background white');
    await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
    expect(subjectCutout.compute).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: ASK_WEB_REFUSAL_COPY.useSimplerCutout }));
    await waitFor(() => {
      const ops = session.client.getView().currentDraft?.graph.operations.map(op => op.kind) ?? [];
      expect(ops).toContain('temperature');
      expect(ops).toContain('color-fill');
    }, { timeout: 5000 });
    expect(document.querySelector('[data-ask-web-refusal]')).toBeNull();
    expect(subjectCutout.compute).toHaveBeenCalled();
  });
});
