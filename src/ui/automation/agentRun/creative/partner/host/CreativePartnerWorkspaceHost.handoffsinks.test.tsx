// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useContext, useLayoutEffect } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { publishAskWorkspaceDraft, useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { useProjectContextHandoffStore } from '@/lib/shell/projectContextHandoff';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_ENGINE_TURN_COPY } from '@/ui/automation/agentRun/creative/partner/askEngineTurnCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_OFFER_COPY } from '@/ui/automation/agentRun/creative/partner/askOfferCopy';
import { noteAskAreaClickPick, resetAskAreaFinderQuestionForTests } from '@/ui/automation/agentRun/creative/partner/area/askAreaFinderQuestion';
import { resetAskReferenceAttachmentState, stageAskReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { ASK_REFERENCE_DROP_COPY } from '@/ui/automation/agentRun/creative/partner/askReferenceDropCopy';
import { clearAskMarkedArea, resetAskAreaState, resolveActiveAskArea, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { engineFailFastGuard } from '@/ui/automation/agentRun/generalImage/engineFailFastGuard';
import { ENGINE_FAILURE_COPY } from '@/ui/automation/agentRun/generalImage/engineProblemFixCopy';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { GeneralImageThreadContext, type GeneralImageThreadSeat } from '@/ui/automation/agentRun/generalImage/generalImageThreadSeat';
import { useGeneralImageKeptUndo } from '@/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo';
import { EditorCommandRegistryProvider, useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import '@/ui/automation/agentRun/creative/partner/testing/askLateModules';

type CanvasEngine = NonNullable<CanvasActions['generalImage']>;
const effects = vi.hoisted(() => ({
  createSession: vi.fn(),
  discover: vi.fn(async () => {}),
  capture: vi.fn<CanvasEngine['capture']>(async () => null),
  propose: vi.fn<GeneralImageWorkerPort['propose']>(),
  experiment: vi.fn<GeneralImageWorkerPort['experiment']>(),
  imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(),
  /** The signals of captures the panel's photo warm-up took; every other capture belongs to a send. */
  warmups: new WeakSet<AbortSignal>(),
  log: [] as string[],
  seen: new Set<string>(),
  inputs: [] as string[],
  connection: null as null | { phase: 'found' | 'connected'; worker: GeneralImageWorkerStatus | null; needsReconnect: boolean },
  connectionListeners: new Set<() => void>(),
  onKept: null as ((result: never) => void) | null,
  onOpenChange: undefined as ((open: boolean) => void) | undefined,
  seat: null as unknown,
  keptBefore: null as (() => unknown) | null,
  /** The panel's read of an added picture waits for this. */
  pictureRead: Promise.resolve() as Promise<void>,
}));

const status: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'sinks-repro', runtime: 'ready',
  provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
};
// The hold on a control that has just changed meaning has its own tests (AskSwapHold); here each press comes at once.
vi.mock('@/ui/primitives/startHeldAfterStop', async original => ({ ...await original<object>(), useHeldAfterSwap: () => false }));

vi.mock('./afterNextPaint', () => ({ afterNextPaint: (work: () => void) => work() }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  const real = actual.generalImageConnection;
  // `effects.connection`, when set, is the engine's connection state; Connect makes it connected and tells readers.
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...real, discover: effects.discover,
    get: () => effects.connection ?? real.get(),
    subscribe: (listener: () => void) => { effects.connectionListeners.add(listener); const stop = real.subscribe(listener); return () => { effects.connectionListeners.delete(listener); stop(); }; },
    connect: async () => {
      if (!effects.connection) return real.connect();
      effects.log.push('CONNECT');
      // Paired first, with the provider's own readiness reported a moment later (its recovery may then lift the pause):
      // what the click itself made is decided before that.
      effects.connection = { phase: 'connected', worker: { ...status, providerReady: false }, needsReconnect: false };
      for (const listener of effects.connectionListeners) listener();
      setTimeout(() => {
        effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
        for (const listener of effects.connectionListeners) listener();
      }, 0);
    } } };
});
vi.mock('@/lib/automation/generalImage/client', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/client')>();
  return {
    ...actual,
    createGeneralImageWorkerClient: (): GeneralImageWorkerPort => ({
      status: async () => status,
      deliveryGateStatus: async () => ({
        version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1,
      }),
      propose: effects.propose, experiment: effects.experiment, imageEdit: effects.imageEdit, cancel: vi.fn(async () => {}),
    }),
  };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = {
    createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null,
    generalImage: { capture: effects.capture },
  };
  return { useCanvasActions: () => actions };
});
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry')>();
  return { GeneralImageTaskEntry: (props: Parameters<typeof actual.GeneralImageTaskEntry>[0]) => {
    // Each request once, in the order the host made it: the hand-offs a send ends in.
    const record = (kind: string, request: { id: number; goal: string; localUpscale?: true; send?: false } | null | undefined) => {
      if (!request || effects.seen.has(`${kind}:${request.id}`)) return;
      effects.seen.add(`${kind}:${request.id}`);
      effects.log.push(`${kind}:${request.goal}${request.localUpscale ? ':local-upscale' : ''}${request.send === false ? ':no-send' : ''}`);
    };
    // The host's own Keep hand-back and the editor History mark a Keep starts from, for a kept engine result.
    const keptUndo = useGeneralImageKeptUndo();
    effects.onKept = props.onKept as never;
    effects.onOpenChange = props.onOpenChange;
    effects.seat = useContext(GeneralImageThreadContext);
    effects.keptBefore = keptUndo.before;
    record('open', props.openRequest);
    record('express', props.expressRequest);
    record('continue', props.continueRequest);
    return <actual.GeneralImageTaskEntry {...props} />;
  } };
});
// The review card's warm-up runs for real. 150 ms after the card opens it reads the photo on this device, which a slow
// machine reaches inside a test's waits, so its captures are marked and `started` can tell them from a send's.
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImagePhotoWarmup', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/GeneralImagePhotoWarmup')>();
  return { GeneralImagePhotoWarmup: (props: Parameters<typeof actual.GeneralImagePhotoWarmup>[0]) =>
    <actual.GeneralImagePhotoWarmup {...props} capture={signal => { effects.warmups.add(signal); return props.capture(signal); }} /> };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));
// jsdom decodes no image: the engine's panel gets the added picture as a finished asset, when `effects.pictureRead` lets it.
vi.mock('@/ui/automation/agentRun/generalImage/generalImageAsset', async importOriginal => ({
  ...await importOriginal<object>(),
  readGeneralImageAsset: async (file: File, role: GeneralImageAsset['role']): Promise<GeneralImageAsset> => {
    await effects.pictureRead;
    return { id: `picture-${file.name}`, name: file.name, role, width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
  },
}));

function RegisteredTools() {
  const registry = useEditorCommandRegistry();
  useLayoutEffect(() => registry.registerCommands([
    { id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: vi.fn() },
    { id: 'tool:clone', title: 'Clone', group: 'Tools', enabled: true, run: vi.fn() },
    { id: 'rotate', title: 'Rotate Layer 90° CCW', group: 'Layer', enabled: true, run: vi.fn() },
  ]).release, [registry]);
  return null;
}

function realSession(photo: ReturnType<typeof createBlankDocument>, options?: { declineText?: string }) {
  const source = { ...creativeAssignmentSourceFixtureV1(), documentId: photo.id, width: photo.width, height: photo.height };
  let branch = 0;
  const controller = createCreativeAssignmentCoordinatorV1({
    sessionId: 'sinks-session',
    assignmentId: 'sinks-a1',
    source: null,
    graph: null,
    coverage: {
      getSnapshot: () => ({ allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 0, modelAttemptsSpent: 0, modelAttemptsLimit: 0,
        automaticRevisionsSpent: 0, automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null }),
      admit: () => ({ code: 'admitted' }),
      revoke: () => {},
      continue: () => ({ code: 'covered' }),
    },
    stages: {
      observe: async request => ({ code: 'observed', source: request.attempt.source }),
      interpret: async request => options?.declineText && request.text === options.declineText
        ? { code: 'refused', reason: 'mark-removal-not-isolated' } : interpretCreativeAssignmentLocallyV1(request),
      propose: async request => {
        if (!request.brief.clauses.some(clause => clause.support === 'executable')) return { code: 'refused', reason: 'unsupported' };
        const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `b-${++branch}`,
          parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
        return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
      },
      render: async request => {
        const frame = { frameId: `f-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
          attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const };
        const evidence = { evidenceId: `proof-${request.attempt.attemptId}`, binding: { attempt: request.attempt, branchId: frame.branchId,
          graphDigest: frame.graphDigest, frameId: frame.frameId, renderGeneration: frame.renderGeneration, quality: 'exact' as const,
          contextManifestDigest: null }, clauseIds: [], channel: 'mechanical' as const, kind: 'native-operations' as const,
          status: 'proven' as const, proofDigest: 'd'.repeat(64), reason: null };
        return { code: 'draft-ready', draft: request.draft, frame, evidence: [evidence] };
      },
      evaluate: async request => ({ code: 'evaluated', evaluation: {
        disposition: request.currentDraft?.graphDigest === request.draft.graphDigest ? 'no-change' : 'present',
        branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } }),
      showRetained: async request => {
        const frame = { frameId: `f-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
          attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const };
        return { code: 'draft-ready', draft: request.draft, frame, evidence: [] };
      },
      dismissPreview: () => {},
      release: () => {},
    },
  });
  const prepareReviewIfReady = () => {
    const current = controller.client.getView();
    if (!current.currentDraft || !current.displayedFrame || !current.source || current.publicationReview || current.execution !== 'idle') return;
    controller.host.notify({
      type: 'publication-review-prepared',
      review: {
        reviewId: `review-${current.currentDraft.branchId}`,
        branchId: current.currentDraft.branchId,
        graphDigest: current.currentDraft.graphDigest,
        source: current.source,
        finalFrameId: current.displayedFrame.frameId,
        proofDigests: ['d'.repeat(64)],
        destination: 'active-document',
        count: 1,
      },
    });
  };
  controller.client.subscribe(() => queueMicrotask(prepareReviewIfReady));
  const recovery = Object.freeze({ retirement: null, busy: false, failure: null, notice: null });
  const provider = { route: 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area', failure: null, working: false } as const;
  const admitSource = vi.fn(async () => {
    controller.host.notify({ type: 'source-changed', source });
    const res = controller.client.dispatch({ type: 'reconcile-source', source });
    return res.code === 'refused' ? res : { code: 'admitted' as const };
  });
  const client = controller.client;
  const session: CreativePartnerCanvasSessionV1 = {
    // Every input Ask's session receives, by type (a later turn is a steer once a photo is admitted).
    client: { ...client, dispatch: (input: Parameters<typeof client.dispatch>[0]) => { effects.inputs.push(input.type); return client.dispatch(input); } },
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: {
      admission: { begin: () => null },
      recovery: { getView: () => recovery, subscribe: () => () => undefined, startFresh: async () => false },
      getConsumed: () => null, install: () => false, invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null,
    },
    demonstration: createCreativePartnerDemonstrationAdapterV1({
      native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined, reconciled: () => false,
      assignment: controller,
    }),
    provider: { getView: () => provider, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: () => false, cancel: vi.fn() },
    protection: { getView: () => protection, subscribe: () => () => undefined, protect: async () => false, proposeUpdate: async () => false, acceptUpdate: async () => false, cancelUpdate: vi.fn(), release: () => false },
    admitSource,
    keep: async review => ({ code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(),
  };
  effects.createSession.mockResolvedValue(session);
  return { controller };
}

// The panel and the paused card load on first use. Loaded here, a started run or a card's button shows within `settle`.
beforeAll(async () => {
  await Promise.all([import('@/ui/automation/agentRun/generalImage/GeneralImageTaskHost'), import('@/ui/automation/agentRun/generalImage/EngineProblemFixRow')]);
}, 120_000);
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  engineFailFastGuard.clear();
  generalImageSessionSetup.clear();
  resetAskAreaState();
  resetAskReferenceAttachmentState();
  useProjectContextHandoffStore.setState({ pending: null, assignmentOccupied: false });
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
  useEditorStore.setState({ document: null, hubOpen: false });
  useEditorStore.getState().clearHistory();
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0, automatic: false, surface: 'legacy', editorPanelsVisible: false, open: false });
  useLibraryStore.setState({ projects: [] });
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
  effects.capture.mockReset();
  effects.capture.mockResolvedValue(null);
  effects.log.length = 0;
  effects.inputs.length = 0;
  effects.connection = null;
  effects.pictureRead = Promise.resolve();
  effects.onOpenChange = undefined;
  effects.seat = null;
  effects.seen.clear();
});


const pause = () => {
  engineFailFastGuard.recordFailure();
  engineFailFastGuard.recordFailure();
  engineFailFastGuard.recordFailure();
};
const ENGINE_OPEN_NAMES = [ASK_COPY.openInEngine, ASK_OFFER_COPY.sendToEngine, ASK_OFFER_COPY.reviewInEngine];
const DEVICE_CANNOT = 'Ask can’t do this on this device, so it needs the image engine.';
const cardReason = () => document.querySelector('[data-general-image-send-card] [data-general-image-send-device-cannot]')?.textContent ?? null;
const occurrences = (text: string) => (document.body.textContent ?? '').split(text).length - 1;
const token = 'a'.repeat(64);
const remembered = {
  pairingAddress: `http://127.0.0.1:48732/#${token}`, sharePreviews: true, maxModelCostMicros: 900_000,
  pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
} as const;

/** One request family from review rounds 1-3: how the photo, engine and area are set up, and the words sent. */
type Family = Readonly<{
  name: string;
  engine: 'remembered' | 'offered';
  words: readonly string[];
  size?: readonly [number, number];
  brushed?: boolean;
  declineText?: string;
  /** Ask took the send and made the hand-off itself (its automatic open or declined-removal review), not the host. */
  viaAsk?: true;
}>;
/** The sink each family's unpaused send ends in (checked by each family's test). */
const FAMILY_SINKS: string[] = [];
const FAMILIES: readonly Family[] = [
  { name: 'removal', engine: 'remembered', words: ['Remove the logo'], viaAsk: true },
  { name: 'marked-area removal', engine: 'remembered', words: ['Remove this'], size: [4, 1], brushed: true, declineText: 'Remove this', viaAsk: true },
  { name: 'glass', engine: 'remembered', words: ['Make the glass look realistic'] },
  { name: 'compound perspective (crop)', engine: 'remembered', words: ['Straighten the verticals and crop to 1200 × 900'], size: [1600, 1200] },
  { name: 'compound perspective (tone)', engine: 'remembered', words: ['Fix the perspective and brighten the photo.'], size: [1600, 1200] },
  { name: 'express', engine: 'remembered', words: ['Put it on a beach'] },
  { name: 'auto-open', engine: 'remembered', words: ['Make it brighter', 'Put it on a beach'], viaAsk: true },
  { name: 'editor-tools', engine: 'remembered', words: ['rotate left'] },
  { name: 'editor-tools, offered', engine: 'offered', words: ['rotate left'] },
  { name: 'offer without a remembered setup', engine: 'offered', words: ['Put it on a beach'] },
];

/**
 * The engine requests the send ended in, in order, each with its kind (review `open`, `express` or `continue`) and goal.
 * The engine's panel acts on these props alone, so equal requests mean equal behaviour; what the panel then shows is
 * left out because its lazy parts load on their own timing.
 */
const handOffs = () => [...effects.log];
/** What the paused line's Open in engine makes of a hand-off: a send that would start on its own opens as a review. */
const asReviewed = (log: readonly string[]) => log.map(entry => entry.replace(/^(express|continue):/, 'open:'));
/** Whether anything began a run: the photo captured for a send, or the provider called. */
const sendCaptures = () => effects.capture.mock.calls.filter(([signal]) => !effects.warmups.has(signal));
const started = () => sendCaptures().length > 0 || effects.propose.mock.calls.length > 0;
/** The paused line's Open in engine (the block itself, its request id, and its one button). */
const pausedBlock = () => document.querySelector<HTMLElement>('[data-ask-engine-paused]');
/** Sends words from Ask's composer, as the person does. */
async function sendWords(words: string) {
  const composer = screen.getByRole('textbox');
  fireEvent.change(composer, { target: { value: words } });
  fireEvent.click(composer.closest('form')!.querySelector('button[type="submit"]')!);
  await settle();
}
/** Lets the engine's panel load and act on a request (its parts load lazily), so a started run would show. */
async function settle(times = 12) {
  for (let i = 0; i < times; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
}
async function run(family: Family, paused: boolean) {
  const [width, height] = family.size ?? [100, 100];
  const photo = createBlankDocument(width, height, 'Product');
  if (family.brushed) {
    const asset: GeneralImageAsset = {
      id: 'source', name: 'Product.png', role: 'source',
      ...encodeGeneralImagePixels(4, 1, new Uint8Array([60, 70, 80, 255, 60, 70, 80, 255, 60, 70, 80, 255, 60, 70, 80, 255]))!,
    };
    effects.capture.mockResolvedValue({ binding: { documentId: photo.id, revision: photo.revision, generation: 1 }, sourceKey: 's1', asset });
  }
  effects.propose.mockRejectedValue(new Error('no provider in tests'));
  useEditorStore.setState({ document: photo });
  if (family.brushed) setAskMarkedArea({ documentId: photo.id, revision: photo.revision, width, height }, new Float32Array(width * height).fill(0.8));
  if (family.engine === 'remembered') generalImageSessionSetup.set(remembered);
  else generalImageSessionSetup.offer(token);
  realSession(photo, family.declineText ? { declineText: family.declineText } : undefined);
  render(<EditorCommandRegistryProvider><TooltipProvider>
    <RegisteredTools />
    <CreativePartnerWorkspaceHost active presentation="column" />
  </TooltipProvider></EditorCommandRegistryProvider>);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  for (const [index, words] of family.words.entries()) {
    // The pause starts just before the last send, so an earlier one sets the scene the same way in both runs.
    if (paused && index === family.words.length - 1) pause();
    fireEvent.change(composer, { target: { value: words } });
    fireEvent.click(composer.closest('form')!.querySelector('button[type="submit"]')!);
    await settle();
  }
}
function reset() {
  cleanup();
  // A brushed family's capture must not leak into the next run.
  effects.capture.mockReset();
  effects.capture.mockResolvedValue(null);
  engineFailFastGuard.clear();
  generalImageSessionSetup.clear();
  resetAskAreaState();
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
  useEditorStore.setState({ document: null, hubOpen: false });
  useEditorStore.getState().clearHistory();
  vi.clearAllMocks();
  effects.log.length = 0;
  effects.seen.clear();
}

describe('the pause holds only at the sinks: a paused send then Open in engine is the unpaused send (fix round 3)', () => {
  for (const family of FAMILIES) {
    it(family.name, async () => {
      await run(family, false);
      // Every family hands off once unpaused, through the route the review rounds named.
      const unpaused = handOffs();
      expect(unpaused).toHaveLength(1);
      FAMILY_SINKS.push(unpaused[0]!.split(':')[0]!);
      if (family.viaAsk) expect(document.body.textContent).toContain(family.words.at(-1)!);
      reset();

      await run(family, true);
      await settle(20);
      // While paused, nothing reaches the engine's panel and no run starts.
      expect(handOffs()).toEqual([]);
      expect(started()).toBe(false);
      // The one paused card, once, with Engine… as its one button; it never starts a run, so it is never express.
      expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(1);
      // No other engine copy beside it, in the reply line or the transcript.
      expect(occurrences(ASK_COPY.engineReply)).toBe(0);
      expect(occurrences('or try the image engine')).toBe(0);
      const block = document.querySelector<HTMLElement>('[data-ask-engine-paused]')!;
      expect(block.dataset.express).toBe('false');
      expect(within(block).getAllByRole('button').map(button => button.textContent)).toEqual([ENGINE_FAILURE_COPY.actions.engine]);
      // Once the pause lifts, Send Again makes the unpaused send's hand-off as a review (round 4): an express send
      // opens its Start card with the same goal and setup, so nothing starts until the person presses Start.
      act(() => { engineFailFastGuard.clear(); });
      await settle();
      fireEvent.click(within(pausedBlock()!).getByRole('button', { name: ENGINE_FAILURE_COPY.actions.sendAgain }));
      await settle();
      expect(handOffs()).toEqual(asReviewed(unpaused));
      expect(started()).toBe(false);
      expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(0);
      expect(occurrences(ENGINE_FAILURE_COPY.back)).toBe(0);
    });

    it(`${family.name}: the pause lifting keeps the held request on screen with Send Again (round 4)`, async () => {
      await run(family, true);
      await settle(20);
      expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(1);
      // The same state change the minute's expiry or the provider's recovery makes.
      act(() => { engineFailFastGuard.clear(); });
      await settle();
      expect(handOffs()).toEqual([]);
      expect(started()).toBe(false);
      expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(0);
      expect(occurrences(ENGINE_FAILURE_COPY.back)).toBe(1);
      const block = document.querySelector<HTMLElement>('[data-ask-engine-paused]')!;
      expect(within(block).getAllByRole('button').map(button => button.textContent)).toEqual([ENGINE_FAILURE_COPY.actions.sendAgain]);
      fireEvent.click(block.querySelector('button')!);
      await settle();
      expect(handOffs()).toHaveLength(1);
      expect(handOffs()[0]!.startsWith('express:')).toBe(false);
      expect(started()).toBe(false);
      expect(occurrences(ENGINE_FAILURE_COPY.back)).toBe(0);
    });
  }

  it('Ask\'s own open after it could not make the change stops at the Send card, whatever setup is remembered', { timeout: 60_000 }, async () => {
    await run(FAMILIES.find(family => family.name === 'auto-open')!, false);
    expect(handOffs()).toEqual(['open:Put it on a beach']);
    const primary = await waitFor(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-general-image-send-primary]');
      expect(button?.disabled).toBe(false);
      return button!;
    }, { timeout: 30_000 });
    await settle(20);
    // The Send card is up, the setup is remembered, and still nothing was captured to send or put to the provider.
    expect(document.querySelector('[data-general-image-express="true"]')).toBeNull();
    expect(started()).toBe(false);
    // It says why it opened, first on the card, and claims nothing about sending: the warm-up may already have run.
    expect(cardReason()).toBe(DEVICE_CANNOT);
    expect(document.querySelector('[data-general-image-send-body]')?.firstElementChild?.textContent).toBe(DEVICE_CANNOT);
    fireEvent.click(primary);
    await waitFor(() => expect(started()).toBe(true), { timeout: 10_000 });
  });

  it('gives the same reason for a removal the device declined, and none on a card a press or the host\'s routing opened', { timeout: 90_000 }, async () => {
    const reasonFor = async (family: Family) => {
      await run(family, false);
      await waitFor(() => expect(document.querySelector('[data-general-image-send-card]')).not.toBeNull(), { timeout: 30_000 });
      const reason = cardReason();
      reset();
      return reason;
    };
    expect(await reasonFor(FAMILIES.find(family => family.name === 'marked-area removal')!)).toBe(DEVICE_CANNOT);
    expect(await reasonFor(FAMILIES.find(family => family.name === 'glass')!)).toBeNull();
    expect(await reasonFor({ name: 'named engine', engine: 'remembered', words: ['Use the image engine to add a hat'] })).toBeNull();
  });

  it('an express send that is not held captures the photo for itself, so `started` sees a run', async () => {
    await run(FAMILIES.find(family => family.name === 'express')!, false);
    await waitFor(() => expect(sendCaptures()).not.toEqual([]), { timeout: 10_000 });
    expect(started()).toBe(true);
  });

  it('a held express hand-off sent again from the paused card pairs, captures and starts nothing until Start (round 4)', async () => {
    await run(FAMILIES.find(family => family.name === 'express')!, true);
    await settle(20);
    expect(document.querySelector<HTMLElement>('[data-ask-engine-paused]')!.dataset.express).toBe('false');
    act(() => { engineFailFastGuard.clear(); });
    await settle();
    fireEvent.click(within(pausedBlock()!).getByRole('button', { name: ENGINE_FAILURE_COPY.actions.sendAgain }));
    await settle(20);
    expect(handOffs()).toEqual(['open:Put it on a beach']);
    // Not even once the review card's own warm-up has read the photo here.
    await waitFor(() => expect(effects.capture).toHaveBeenCalled(), { timeout: 10_000 });
    await settle();
    expect(sendCaptures()).toEqual([]);
    expect(effects.propose).not.toHaveBeenCalled();
    // The express chain (pair, capture, start) never runs. A worker status read may still come from the connection
    // poll or the review card's one worker check (ADR 0097); neither reaches the provider.
    expect(document.querySelector('[data-general-image-express="true"]')).toBeNull();
  });

  it('while a removal is held, the retouch reply leaves out the optional engine clause (round 4)', async () => {
    for (const family of FAMILIES.filter(each => each.name === 'removal' || each.name === 'marked-area removal')) {
      await run(family, true);
      await settle(20);
      expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(1);
      expect(occurrences('or try the image engine')).toBe(0);
      reset();
    }
  });

  it('between them the families reach both kinds of sink a send can end in: the review and an express send', () => {
    // The third kind, a continuation of a kept engine result, goes through the same helper; it needs a kept result.
    expect(new Set(FAMILY_SINKS)).toEqual(new Set(['open', 'express']));
  });
});

describe('a held hand-off belongs to the request that made it (round 5)', () => {
  for (const family of FAMILIES) {
    it(`${family.name}: a later turn drops it, and its stale button opens nothing`, async () => {
      await run(family, true);
      await settle(20);
      const stale = pausedBlock()!.querySelector('button')!;
      effects.inputs.length = 0;
      await sendWords('Make it warmer');
      await settle();
      // The later turn reached Ask's session (a steer once a photo is admitted, else a submit) and dropped the hold.
      expect(effects.inputs.some(type => type === 'steer' || type === 'submit')).toBe(true);
      expect(pausedBlock()).toBeNull();
      expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(0);
      fireEvent.click(stale);
      await settle();
      expect(handOffs().filter(entry => entry.includes(family.words.at(-1)!))).toEqual([]);
      expect(started()).toBe(false);
    });
  }

  it('a steer turn after a held send: the Open in engine under it never opens the abandoned request (Carbon finding 1)', async () => {
    await run(FAMILIES.find(family => family.name === 'auto-open')!, true);
    await settle(20);
    expect(pausedBlock()).not.toBeNull();
    effects.inputs.length = 0;
    await sendWords('rotate left');
    await settle();
    expect(effects.inputs).toContain('steer');
    expect(pausedBlock()).toBeNull();
    // Every name an engine button can carry (it follows the route), but never the composer's own submit.
    for (const name of ENGINE_OPEN_NAMES) for (const button of screen.queryAllByRole('button', { name })) if (button.getAttribute('type') !== 'submit') fireEvent.click(button);
    await settle();
    expect(handOffs().filter(entry => entry.includes('Put it on a beach'))).toEqual([]);
  });

  it('a click on a button shown for an earlier held request does nothing once a newer one is held', async () => {
    await run(FAMILIES.find(family => family.name === 'express')!, true);
    await settle(20);
    const first = pausedBlock()!.dataset.heldRequest;
    await sendWords('Put it in a forest');
    await settle(20);
    const block = pausedBlock();
    // Whatever this turn's route, the line on screen is never the first request's.
    if (block) expect(block.dataset.heldRequest).not.toBe(first);
    if (block) fireEvent.click(block.querySelector('button')!);
    await settle();
    expect(handOffs().filter(entry => entry.includes('Put it on a beach'))).toEqual([]);
  });
});

describe('every way into the engine reads Ask\'s marked area (round 5, Carbon finding 2)', () => {
  const family = FAMILIES.find(each => each.name === 'marked-area removal')!;
  it('unpaused: Open in engine for "Remove this" over a mark opens its sharing review, never an express send', async () => {
    await run(family, false);
    expect(handOffs()).toEqual(['open:Remove this']);
    // Back from the engine's review to Ask, whose reply keeps its own Open in engine (the path Carbon's finding took).
    fireEvent.click(await screen.findByRole('button', { name: 'Back to Ask' }, { timeout: 5_000 }));
    await settle();
    // A removal stops at the Send card even with a remembered setup, so the button says so.
    fireEvent.click(screen.getByRole('button', { name: ASK_OFFER_COPY.reviewInEngine }));
    await settle();
    expect(handOffs()).toEqual(['open:Remove this', 'open:Remove this']);
    expect(handOffs().some(entry => entry.startsWith('express:'))).toBe(false);
  });
  it('paused: the held request opens its sharing review, before and after the pause lifts', async () => {
    await run(family, true);
    await settle(20);
    act(() => { engineFailFastGuard.clear(); });
    await settle();
    fireEvent.click(pausedBlock()!.querySelector('button')!);
    await settle();
    expect(handOffs()).toEqual(['open:Remove this']);
  });
});

describe('a held glass request is answered by its held line, never by the previous draft (round 5, Carbon finding 4)', () => {
  it('after an on-device draft, a paused glass request shows no earlier reply as its answer', async () => {
    const glass: Family = { name: 'glass after a draft', engine: 'remembered', words: ['Make it brighter', 'Make the glass look realistic'] };
    await run(glass, true);
    await settle(20);
    expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(1);
    // The live reply line under the newest request is not the draft's description of "Make it brighter".
    const live = document.querySelector('[data-ask-reply="true"]');
    expect(live?.textContent ?? '').not.toMatch(/bright/iu);
    expect(handOffs()).toEqual([]);
  });
});

describe('a held continuation of a kept result stays a continuation that sends nothing (round 5)', () => {
  async function keepAndSend(engine: 'remembered' | 'offered', paused: boolean) {
    await run({ name: 'kept', engine, words: [] }, false);
    effects.log.length = 0;
    const before = effects.keptBefore!();
    act(() => { useEditorStore.getState().addLayer({ name: 'Kept result' }); });
    const layerId = useEditorStore.getState().activeLayerId!;
    act(() => { effects.onKept!({ outcome: 'kept', before, layerId } as never); });
    await settle();
    if (paused) pause();
    await sendWords('Put it on a beach');
    await settle(20);
  }
  for (const engine of ['remembered', 'offered'] as const) {
    it(`${engine}: unpaused it continues; paused, Engine… opens the Engine Door and Send Again continues the kept task without sending`, async () => {
      await keepAndSend(engine, false);
      expect(handOffs()).toEqual(['continue:Put it on a beach']);
      reset();
      await keepAndSend(engine, true);
      expect(handOffs()).toEqual([]);
      // While paused the card's one button is Engine…: it opens the Engine Door and hands nothing to the engine.
      fireEvent.click(within(pausedBlock()!).getByRole('button', { name: ENGINE_FAILURE_COPY.actions.engine }));
      await settle();
      expect(document.querySelector('[data-ask-engine-door]')).not.toBeNull();
      expect(handOffs()).toEqual([]);
      act(() => { engineFailFastGuard.clear(); });
      await settle();
      fireEvent.click(within(pausedBlock()!).getByRole('button', { name: ENGINE_FAILURE_COPY.actions.sendAgain }));
      await settle();
      expect(handOffs()).toEqual(['continue:Put it on a beach:no-send']);
      await settle(20);
      // Nothing reaches the provider and no express chain runs. (The review's on-device photo warm-up may capture the
      // photo locally once the panel's code has loaded; that sends nothing.)
      expect(effects.propose).not.toHaveBeenCalled();
      expect(document.querySelector('[data-general-image-express="true"]')).toBeNull();
    });
  }
});

describe('a second press that leaves out an older mark', () => {
  const composer = () => screen.getByRole('textbox');
  const sendButton = () => screen.getByTestId('drive-ask-send');
  const line = () => document.querySelector('[data-ask-route-line]')?.textContent;
  const press = async () => { fireEvent.click(sendButton()); await settle(); };
  const later = () => { const at = Date.now() + 1_000; vi.spyOn(Date, 'now').mockImplementation(() => at); };
  /** A click still being found, as the canvas names it. */
  const find = () => {
    const end = noteAskAreaClickPick({ lands: () => true, held: () => {}, cancel: () => { end(); clearAskMarkedArea(useEditorStore.getState().document); } });
  };
  afterEach(() => { resetAskAreaFinderQuestionForTests(); });

  for (const words of ['Remove this', 'Put it on a beach']) {
    it(`"${words}": says so on the button first, then stops at the Send card with nothing started`, async () => {
      await run({ name: 'none', engine: 'remembered', words: [], size: [4, 1], brushed: true }, false);
      find();
      fireEvent.change(composer(), { target: { value: words } });
      await press();
      expect(handOffs()).toEqual([]);
      expect(sendButton().getAttribute('aria-label')).toBe(ASK_OFFER_COPY.reviewInEngine);
      expect(line()).toMatch(/^Image engine/u);
      later();
      await press();
      await settle(20);
      expect(handOffs()).toEqual([`open:${words}`]);
      expect(started()).toBe(false);
    });
  }

  it('a continuation of a kept result only fills in its direction', async () => {
    await run({ name: 'kept', engine: 'remembered', words: [], size: [4, 1], brushed: true }, false);
    const before = effects.keptBefore!();
    act(() => { useEditorStore.getState().addLayer({ name: 'Kept result' }); });
    act(() => { effects.onKept!({ outcome: 'kept', before, layerId: useEditorStore.getState().activeLayerId! } as never); });
    await settle();
    find();
    fireEvent.change(composer(), { target: { value: 'Put it on a beach' } });
    await press();
    expect(sendButton().getAttribute('aria-label')).toBe(ASK_OFFER_COPY.reviewInEngine);
    later();
    await press();
    expect(handOffs()).toEqual(['continue:Put it on a beach:no-send']);
  });

  it('with no older mark the press takes the route the button already named', async () => {
    await run({ name: 'none', engine: 'remembered', words: [] }, false);
    find();
    fireEvent.change(composer(), { target: { value: 'Put it on a beach' } });
    const named = sendButton().getAttribute('aria-label');
    await press();
    expect(sendButton().getAttribute('aria-label')).toBe(named);
    later();
    await press();
    expect(handOffs()).toEqual(['express:Put it on a beach']);
  });
});

describe('the line under the box after an engine Keep', () => {
  it.each([
    ['names the image service the next request may pay, with the allowance', 'gemini', / · up to \$2\.00 for paid images from Gemini$/u],
    ['names none once the engine uses another service than the approved one', 'openai', / · up to \$2\.00 for paid images$/u],
  ] as const)('%s', async (_name, provider, said) => {
    const imageService = { provider, model: 'gemini-nano-banana-2.1' } as unknown as GeneralImageWorkerStatus['imageService'];
    effects.connection = { phase: 'connected', worker: { ...status, imageService }, needsReconnect: false };
    await run({ name: 'kept', engine: 'remembered', words: [] }, false);
    act(() => { generalImageSessionSetup.set({ ...remembered, allowImageServices: true, maxImageCostMicros: 2_000_000, imageServiceName: 'gemini / gemini-nano-banana-2.1' }); });
    const before = effects.keptBefore!();
    act(() => { useEditorStore.getState().addLayer({ name: 'Kept result' }); });
    act(() => { effects.onKept!({ outcome: 'kept', before, layerId: useEditorStore.getState().activeLayerId! } as never); });
    await settle();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Put it on a beach' } });
    await settle();
    expect(document.querySelector('[data-ask-route-line]')?.textContent).toMatch(said);
  });
});

describe('engine copy changes only for a request that is held (round 5)', () => {
  for (const words of ['Erase the stamp', 'Remove the label on the bottle', 'Remove the objects']) {
    it(`"${words}" never hands off, so the pause leaves its reply as it is`, async () => {
      const family: Family = { name: words, engine: 'remembered', words: [words] };
      await run(family, false);
      const unpaused = occurrences('or try the image engine');
      expect(handOffs()).toEqual([]);
      reset();
      await run(family, true);
      await settle(20);
      expect(pausedBlock()).toBeNull();
      expect(occurrences('or try the image engine')).toBe(unpaused);
    });
  }
});

describe('Connect Image Engine is the person\'s own click (round 5)', () => {
  async function connectWithWords(paused: boolean) {
    effects.connection = { phase: 'found', worker: null, needsReconnect: false };
    await run({ name: 'connect', engine: 'remembered', words: [] }, false);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Put it on a beach' } });
    await settle();
    if (paused) pause();
    const options = document.querySelector<HTMLDetailsElement>('details[data-ask-header-options]')!;
    options.open = true;
    fireEvent(options, new Event('toggle'));
    await settle();
    // Until the host gives Ask the engine's door, Image Engine… shows the engine's status, with Connect, in place.
    fireEvent.click(screen.getByRole('button', { name: 'Image Engine…' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Image Engine' }));
    await settle();
  }
  it('paused or not, the words waiting in the composer go where the click sends them, never held', async () => {
    await connectWithWords(false);
    const unpaused = handOffs();
    expect(unpaused).toEqual(['CONNECT', 'express:Put it on a beach']);
    reset();
    effects.connection = null;
    await connectWithWords(true);
    expect(handOffs()).toEqual(unpaused);
    expect(pausedBlock()).toBeNull();
    // The words are a turn now, so they are not also waiting in the box.
    expect(document.querySelector('[data-ask-turn-bubble]')?.textContent).toBe('Put it on a beach');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('Ask Again after a Send card closed unsent', { timeout: 60_000 }, () => {
  const again = () => document.querySelector<HTMLButtonElement>('[data-ask-latest-actions] [data-ask-turn-again]');
  const card = () => document.querySelector('[data-general-image-send-card]');
  const closeCard = async () => {
    await waitFor(() => expect(card()).not.toBeNull(), { timeout: 30_000 });
    fireEvent.click(screen.getByRole('button', { name: 'Back to Ask' }));
    await settle();
    expect(card()).toBeNull();
  };

  for (const name of ['auto-open', 'glass', 'offer without a remembered setup']) {
    it(`${name}: stays visible on that turn, and shows the card again without sending`, async () => {
      const family = FAMILIES.find(each => each.name === name)!, words = family.words.at(-1)!;
      await run(family, false);
      await closeCard();
      expect(again()).not.toBeNull();
      expect(again()!.closest('[data-ask-request]')?.textContent).toContain(words);
      expect(again()!.closest('[data-ask-latest-actions]')!.className).not.toContain('opacity-0');
      const bubbles = document.querySelectorAll('[data-ask-turn-bubble]').length;
      fireEvent.click(again()!);
      await waitFor(() => expect(card()).not.toBeNull(), { timeout: 30_000 });
      await settle(20);
      expect(cardReason()).toBeNull();
      expect(handOffs()).toEqual([`open:${words}`, `open:${words}`]);
      expect(started()).toBe(false);
      expect(document.querySelectorAll('[data-ask-turn-bubble]')).toHaveLength(bubbles);
      // Closed again, the way back is there again; the next request takes it away.
      await closeCard();
      expect(again()!.closest('[data-ask-latest-actions]')!.className).not.toContain('opacity-0');
      await sendWords('Make it warmer');
      await settle();
      expect(document.querySelector('[data-ask-latest-actions]:not([class*="opacity-0"])')).toBeNull();
    });
  }

  it('comes back with the words as they were edited on the card, each time it closes', async () => {
    await run({ name: 'none', engine: 'offered', words: [] }, false);
    await sendWords('Put it on a beach');
    const edit = async (from: string, to: string) => {
      await waitFor(() => expect(card()).not.toBeNull(), { timeout: 30_000 });
      fireEvent.click(within(card() as HTMLElement).getByRole('button', { name: 'Full setup' }));
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'Change Request' }));
      fireEvent.change(screen.getByDisplayValue(from), { target: { value: to } });
      fireEvent.click(screen.getByRole('button', { name: 'Back to Ask' }));
      await settle();
      fireEvent.click(again()!);
      await waitFor(() => expect(card()).not.toBeNull(), { timeout: 30_000 });
      await settle(20);
    };
    await edit('Put it on a beach', 'Put it on a sunny beach');
    expect(card()!.textContent).toContain('Put it on a sunny beach');
    await edit('Put it on a sunny beach', 'Put it on a rocky beach');
    expect(card()!.textContent).toContain('Put it on a rocky beach');
    // Words emptied on the card leave the request itself to ask again.
    await edit('Put it on a rocky beach', ' ');
    expect(handOffs()).toEqual(['open:Put it on a beach', 'open:Put it on a sunny beach', 'open:Put it on a rocky beach', 'open:Put it on a rocky beach']);
    expect([...document.querySelectorAll('[data-ask-turn-bubble]')].map(bubble => bubble.textContent)).toEqual(['Put it on a beach']);
    expect(started()).toBe(false);
  });

  it('a request that would start at once with the remembered setup stops at the card when it is asked again', async () => {
    await run({ name: 'none', engine: 'offered', words: [] }, false);
    await sendWords('Put it on a beach');
    await closeCard();
    act(() => { generalImageSessionSetup.set(remembered); });
    await settle();
    fireEvent.click(again()!);
    await waitFor(() => expect(card()).not.toBeNull(), { timeout: 30_000 });
    await settle(20);
    expect(handOffs()).toEqual(['open:Put it on a beach', 'open:Put it on a beach']);
    expect(started()).toBe(false);
  });
});

describe('an added picture stays with its request', { timeout: 60_000 }, () => {
  const LOOK = 'Match the look of this image.';
  const card = () => document.querySelector<HTMLElement>('[data-general-image-send-card]');
  const pictures = () => [...document.querySelectorAll('[data-general-image-send-reference-item]')].map(item => item.textContent);
  const addPicture = (name = 'warm-room.png') => act(() => stageAskReference(useEditorStore.getState().document!.id,
    { file: new File(['x'], name, { type: 'image/png' }), name, width: 640, height: 480 }));
  const cardShown = async () => {
    await waitFor(() => expect(card()).not.toBeNull(), { timeout: 30_000 });
    await settle(20);
  };
  const closeCard = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Back to Ask' }));
    await settle();
    expect(card()).toBeNull();
  };
  /** A photo with Ask open and, for the turns Ask answers before it opens the engine, a draft on it already. */
  const start = async (engine: Family['engine'], first: readonly string[] = []) => run({ name: 'none', engine, words: first }, false);
  const button = (name: string | RegExp) => screen.getByRole('button', { name });
  const againButton = () => document.querySelector<HTMLButtonElement>('[data-ask-latest-actions] [data-ask-turn-again]')!;
  const bubbles = () => [...document.querySelectorAll('[data-ask-turn-bubble]')].map(bubble => bubble.textContent);
  const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
  const PUT = 'Put this image in the photo.', ON_WALL = 'Put this image in the photo, on the wall.';
  const editOnCard = async (from: string, to: string) => {
    fireEvent.click(within(card()!).getByRole('button', { name: 'Full setup' }));
    await settle();
    fireEvent.click(button('Change Request'));
    fireEvent.change(screen.getByDisplayValue(from), { target: { value: to } });
  };

  it.each([
    ['its offer in the thread', 'offered', () => fireEvent.click(button(ASK_OFFER_COPY.reviewInEngine))],
    ['its offer with a remembered setup, which would have started at once', 'remembered', () => fireEvent.click(button(ASK_OFFER_COPY.reviewInEngine))],
    ['Ask Again', 'offered', () => fireEvent.click(againButton())],
  ] as const)('comes back by %s, with the edited words and the mark, and nothing is sent', async (_way, engine, goBack) => {
    await start(engine, ['Make it brighter']);
    const photo = useEditorStore.getState().document!;
    const mark = new Float32Array(photo.width * photo.height).fill(0.8, 0, 40);
    addPicture();
    await sendWords(PUT);
    act(() => setAskMarkedArea({ documentId: photo.id, revision: photo.revision, width: photo.width, height: photo.height }, mark));
    await cardShown();
    expect(pictures()).toHaveLength(1);
    await editOnCard(PUT, ON_WALL);
    await closeCard();
    const said = bubbles();
    goBack();
    await cardShown();
    expect(pictures()).toEqual([expect.stringContaining('warm-room.png')]);
    expect(card()!.textContent).toContain(ON_WALL);
    expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask).toBe(mark);
    expect(document.querySelector<HTMLInputElement>('[data-general-image-send-reference-toggle]')?.checked ?? false).toBe(false);
    expect(bubbles()).toEqual(said);
    expect(started()).toBe(false);
  });

  it('comes back once the engine is connected again', async () => {
    await start('offered', ['Make it brighter']);
    addPicture();
    await sendWords(PUT);
    await cardShown();
    await editOnCard(PUT, ON_WALL);
    await closeCard();
    act(() => { generalImageSessionSetup.clear(); effects.connection = { phase: 'found', worker: null, needsReconnect: false }; });
    await settle();
    const said = bubbles();
    fireEvent.click(againButton());
    await settle();
    expect(card()).toBeNull();
    act(() => { generalImageSessionSetup.offer(token); });
    fireEvent.click(button('Connect Image Engine'));
    await cardShown();
    expect(pictures()).toHaveLength(1);
    expect(card()!.textContent).toContain(ON_WALL);
    expect(bubbles()).toEqual(said);
    expect(started()).toBe(false);
  });

  it('comes back when the same words are sent again', async () => {
    await start('remembered');
    addPicture();
    await sendWords('Place our logo on the mug');
    await cardShown();
    await closeCard();
    await sendWords('Place our logo on the mug');
    await cardShown();
    expect(pictures()).toHaveLength(1);
    expect(started()).toBe(false);
    // Other words are another request: they never take the first one's picture.
    await closeCard();
    await sendWords('Put it on a beach');
    await settle(20);
    expect(pictures()).toEqual([]);
  });

  it('goes with a request that waited while the engine was paused', async () => {
    await start('remembered');
    pause();
    addPicture();
    await sendWords(LOOK);
    expect(pausedBlock()).not.toBeNull();
    act(() => { engineFailFastGuard.clear(); });
    await settle();
    fireEvent.click(within(pausedBlock()!).getByRole('button', { name: ENGINE_FAILURE_COPY.actions.sendAgain }));
    await cardShown();
    expect(pictures()).toHaveLength(1);
    expect(started()).toBe(false);
  });

  it('goes with the part of the request that only the engine can do', async () => {
    await start('offered');
    addPicture();
    await sendWords('Make it brighter and put this image in the photo');
    // It was sent with that request, so words written since do not claim it.
    fireEvent.change(box(), { target: { value: 'Crop it a little' } });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-ask-engine-remainder] button')!);
    await cardShown();
    expect(pictures()).toHaveLength(1);
    expect(started()).toBe(false);
  });

  it('comes back when the card closed before the picture was read', async () => {
    let read = () => {};
    effects.pictureRead = new Promise<void>(resolve => { read = resolve; });
    await start('offered');
    addPicture();
    await sendWords(LOOK);
    await cardShown();
    expect(pictures()).toEqual([]);
    await closeCard();
    read();
    fireEvent.click(againButton());
    await cardShown();
    expect(pictures()).toHaveLength(1);
    expect(started()).toBe(false);
  });

  it.each(['offered', 'remembered'] as const)('words that mean a picture are not sent without one (%s)', async engine => {
    await start(engine);
    await sendWords(LOOK);
    expect(handOffs()).toEqual([]);
    expect(effects.inputs).toEqual([]);
    expect(started()).toBe(false);
    expect(box().value).toBe(LOOK);
    expect(document.body.textContent).toContain(ASK_REFERENCE_DROP_COPY.missing);
    addPicture();
    await sendWords(LOOK);
    await cardShown();
    expect(pictures()).toHaveLength(1);
    expect(document.body.textContent).not.toContain(ASK_REFERENCE_DROP_COPY.missing);
    expect(started()).toBe(false);
  });

  it.each(['Use this photo as the background, and add a big SALE title', 'Make the reference photo look like a painting',
  ])('words that may be about the open photo go as they are: %s', async words => {
    await start('remembered');
    await sendWords(words);
    expect(handOffs()).toEqual([`express:${words}`]);
    expect(document.body.textContent).not.toContain(ASK_REFERENCE_DROP_COPY.missing);
  });

  it('the sentence the box wrote for a picture is not sent once that picture is removed', async () => {
    await start('remembered');
    addPicture();
    fireEvent.change(box(), { target: { value: 'Keep the mug sharp' } });
    fireEvent.click(await screen.findByRole('button', { name: ASK_REFERENCE_DROP_COPY.uses['match-look'].label }));
    const words = box().value;
    expect(words).toContain('Keep the mug sharp');
    fireEvent.click(button(/^Remove .*warm-room/u));
    await sendWords(words);
    expect(handOffs()).toEqual([]);
    expect(box().value).toBe(words);
    expect(document.body.textContent).toContain(ASK_REFERENCE_DROP_COPY.missing);
  });

  describe('a follow-up on a kept result', () => {
    const MORE_LIKE_IT = 'Make it look more like this image';
    /** The engine's task ends in a Keep, as the panel reports one: the result first, then that the panel closed. */
    const keepResult = async () => {
      const before = effects.keptBefore!();
      act(() => { useEditorStore.getState().addLayer({ name: 'Kept result' }); });
      act(() => { effects.onKept!({ outcome: 'kept', before, layerId: useEditorStore.getState().activeLayerId! } as never); effects.onOpenChange!(false); });
      await settle();
      effects.log.length = 0;
    };

    it('goes on with the picture its task began with, until that task is gone', async () => {
      await start('offered');
      addPicture();
      await sendWords('Place our logo on the mug');
      await cardShown();
      await keepResult();
      await sendWords(MORE_LIKE_IT);
      expect(handOffs()).toEqual([`continue:${MORE_LIKE_IT}`]);
      expect(document.body.textContent).not.toContain(ASK_REFERENCE_DROP_COPY.missing);
      // Closed without a Keep, the follow-up took the task with it: the next one would start afresh, without the picture.
      act(() => { effects.onOpenChange!(false); });
      await settle();
      await sendWords(MORE_LIKE_IT);
      expect(handOffs()).toEqual([`continue:${MORE_LIKE_IT}`]);
      expect(box().value).toBe(MORE_LIKE_IT);
      expect(document.body.textContent).toContain(ASK_REFERENCE_DROP_COPY.missing);
    });

    it('is not sent when its task left the box at once without one', async () => {
      // The photo is never read, so the task stays as it was sent and no card asks again.
      effects.capture.mockReturnValue(new Promise(() => {}));
      await start('remembered');
      await sendWords('Put it on a beach');
      expect(handOffs()).toEqual(['express:Put it on a beach']);
      await keepResult();
      await sendWords(MORE_LIKE_IT);
      expect(handOffs()).toEqual([]);
      expect(box().value).toBe(MORE_LIKE_IT);
      expect(document.body.textContent).toContain(ASK_REFERENCE_DROP_COPY.missing);
      // Any other follow-up goes on as it did.
      await sendWords('Make the sand whiter');
      expect(handOffs()).toEqual(['continue:Make the sand whiter']);
    });
  });

  it('words refused for want of a picture leave a discarded result its Undo, until the picture is added', async () => {
    effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
    await start('remembered');
    const seat = () => effects.seat as GeneralImageThreadSeat;
    const undo = vi.fn(), finish = vi.fn(() => { seat().onDiscardWaiting!(null); effects.onOpenChange!(false); });
    act(() => { effects.onOpenChange!(true); seat().onDiscardWaiting!({ finish, undo }); });
    await settle();
    await sendWords(LOOK);
    expect(finish).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    expect(box().value).toBe(LOOK);
    expect(document.body.textContent).toContain(ASK_REFERENCE_DROP_COPY.missing);
    expect(handOffs()).toEqual([]);
    // Asking whether the words may go hands nothing over: the picture is still in the box when they do.
    addPicture();
    fireEvent.click(box().closest('form')!.querySelector('button[type="submit"]')!);
    await cardShown();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(pictures()).toHaveLength(1);
    expect(started()).toBe(false);
  });

  it('a card whose picture was taken off takes the one added since, whatever else its words ask for', async () => {
    await start('offered');
    addPicture();
    await sendWords('Match the look of this image but keep the mug sharp');
    await cardShown();
    fireEvent.click(within(card()!).getByRole('button', { name: /^Remove .*warm-room/u }));
    await closeCard();
    addPicture('cool-room.png');
    fireEvent.click(againButton());
    await cardShown();
    expect(pictures()).toEqual([expect.stringContaining('cool-room.png')]);
    expect(started()).toBe(false);
  });

  describe('a picture added for the words in the box', () => {
    const OWN = 'Place our logo on the mug', type = (value: string) => fireEvent.change(box(), { target: { value } });
    const addLogo = () => { addPicture('our-logo.png'); type(OWN); };
    const inBox = () => screen.queryByRole('button', { name: /^Remove .*our-logo/u }) !== null;
    const sendBox = async () => { fireEvent.click(box().closest('form')!.querySelector('button[type="submit"]')!); await settle(); };

    const OTHER = 'Match the lighting of this photo, and add a lamp on the desk';
    it.each([
      ['Send Again on a paused one', 'remembered', async () => {
        pause();
        await sendWords(OTHER);
        act(() => { engineFailFastGuard.clear(); });
        await settle();
        return () => within(pausedBlock()!).getByRole('button', { name: ENGINE_FAILURE_COPY.actions.sendAgain });
      }],
      ['Ask Again on a closed card', 'offered', async () => {
        await sendWords(OTHER);
        await cardShown();
        await closeCard();
        return againButton;
      }],
    ] as const)('is not taken by another request: %s', async (_way, engine, sendOther) => {
      await start(engine, engine === 'offered' ? ['Make it brighter'] : []);
      const other = await sendOther();
      addLogo();
      fireEvent.click(other());
      await cardShown();
      expect(pictures()).toEqual([]);
      await closeCard();
      expect(inBox()).toBe(true);
      type(OWN);
      await sendBox();
      await cardShown();
      expect(pictures()).toEqual([expect.stringContaining('our-logo.png')]);
      expect(started()).toBe(false);
    });

    it('stays when another request cannot go without one, which takes only a picture added for it or left with no words', async () => {
      await start('remembered');
      await sendWords('Make it brighter and match the lighting of this photo');
      effects.log.length = 0;
      const other = () => document.querySelector<HTMLButtonElement>('[data-ask-engine-remainder] button')!;
      const refused = (line: string) => {
        expect(handOffs()).toEqual([]);
        expect(document.body.textContent).toContain(line);
      };
      addLogo();
      fireEvent.click(other());
      await settle();
      refused(ASK_REFERENCE_DROP_COPY.taken);
      expect(inBox()).toBe(true);
      expect(box().value).toBe(OWN);
      // With no picture there the box asks for one, and the one added then is for that request, not for its own words.
      fireEvent.click(button(/^Remove .*our-logo/u));
      fireEvent.click(other());
      await settle();
      refused(ASK_REFERENCE_DROP_COPY.missing);
      addPicture();
      fireEvent.click(other());
      await cardShown();
      expect(pictures()).toEqual([expect.stringContaining('warm-room.png')]);
      expect(started()).toBe(false);
    });

    it('goes with the other request once its own words are cleared', async () => {
      await start('remembered');
      await sendWords('Make it brighter and match the lighting of this photo');
      addLogo();
      type('');
      fireEvent.click(document.querySelector<HTMLButtonElement>('[data-ask-engine-remainder] button')!);
      await cardShown();
      expect(pictures()).toEqual([expect.stringContaining('our-logo.png')]);
      expect(started()).toBe(false);
    });
  });

  it('a picture taken off the card is asked for before the card comes back', async () => {
    await start('offered');
    addPicture();
    await sendWords(LOOK);
    await cardShown();
    fireEvent.click(within(card()!).getByRole('button', { name: /^Remove .*warm-room/u }));
    await closeCard();
    fireEvent.click(againButton());
    await settle(20);
    expect(card()).toBeNull();
    expect(document.body.textContent).toContain(ASK_REFERENCE_DROP_COPY.missing);
    addPicture('cool-room.png');
    fireEvent.click(againButton());
    await cardShown();
    expect(pictures()).toEqual([expect.stringContaining('cool-room.png')]);
    expect(started()).toBe(false);
  });
});

describe('a request the engine takes is a turn in the thread', () => {
  const latestTurn = () => [...document.querySelectorAll<HTMLElement>('[data-ask-now] [data-ask-request]')].at(-1);
  const said = (turn: Element | undefined) => turn?.querySelector('[data-ask-turn-bubble], [data-ask-turn-pill]')?.textContent;
  const replies = () => [...document.querySelectorAll('[data-ask-reply]')].map(reply => reply.textContent);
  /** The panel's code loads on the first open, which takes its own time when this block runs alone. */
  const panelOpen = () => waitFor(() => expect(document.querySelector('[data-ask-now-turn="engine"]')).not.toBeNull(), { timeout: 30_000 });
  const beach: Family = { name: 'beach', engine: 'remembered', words: ['Put it on a beach'] };

  for (const family of [...FAMILIES.filter(each => !each.viaAsk),
    { name: 'named engine', engine: 'remembered', words: ['Use the image engine to add a hat'] } as Family]) {
    it(`${family.name}: the person's words, then one line that names the route and leads to the engine's turn`, { timeout: 60_000 }, async () => {
      await run(family, false);
      await panelOpen();
      expect(handOffs()).toHaveLength(1);
      expect(said(latestTurn())).toBe(family.words.at(-1));
      expect(replies()).toEqual([ASK_ENGINE_TURN_COPY.line.engine]);
      const engineTurn = document.querySelector<HTMLElement>('[data-ask-now-turn="engine"]')!;
      // Words, route, engine: in that order.
      const route = document.querySelector('[data-ask-engine-route="engine"]')!;
      expect(route.previousElementSibling).toBe(latestTurn());
      expect(route.nextElementSibling).toBe(engineTurn);
      fireEvent.click(within(route as HTMLElement).getByRole('button', { name: ASK_ENGINE_TURN_COPY.showName.engine }));
      expect(document.activeElement).toBe(engineTurn);
      // Nothing claims that the photo stayed here.
      expect(document.querySelector('[data-ask-turn-route="true"]')).toBeNull();
    });
  }

  it('a larger copy made here says so, and never names the engine', async () => {
    await run({ name: 'upscale', engine: 'remembered', words: ['Upscale to 2x'] }, false);
    await panelOpen();
    expect(handOffs()).toEqual(['open:Upscale to 2x:local-upscale']);
    expect(said(latestTurn())).toBe('Upscale to 2x');
    expect(replies()).toEqual([ASK_ENGINE_TURN_COPY.line.device]);
  });

  it('a request Ask answered first keeps its one bubble and gains the route line', async () => {
    await run(FAMILIES.find(family => family.name === 'auto-open')!, false);
    await panelOpen();
    expect(handOffs()).toHaveLength(1);
    expect([...document.querySelectorAll('[data-ask-turn-bubble]')].filter(bubble => bubble.textContent === 'Put it on a beach')).toHaveLength(1);
    expect(document.querySelector('[data-ask-engine-route="engine"]')?.previousElementSibling).toBe(latestTurn());
  });

  it('a paused request is in the thread too, once, and Send Again adds no second turn', async () => {
    await run(beach, true);
    await settle(20);
    expect(said(latestTurn())).toBe('Put it on a beach');
    expect(pausedBlock()).not.toBeNull();
    act(() => { engineFailFastGuard.clear(); });
    await settle();
    fireEvent.click(within(pausedBlock()!).getByRole('button', { name: ENGINE_FAILURE_COPY.actions.sendAgain }));
    await settle(20);
    expect(document.querySelectorAll('[data-ask-turn-bubble]')).toHaveLength(1);
    expect(replies()).toEqual([ASK_ENGINE_TURN_COPY.line.engine]);
  });

  it('a request handed over from another surface is a turn', async () => {
    await run({ ...beach, words: [] }, false);
    act(() => { publishAskWorkspaceDraft('Add a hat', 'engine', useEditorStore.getState().document!.id); });
    await settle(20);
    expect(handOffs()).toEqual(['open:Add a hat']);
    expect(said(latestTurn())).toBe('Add a hat');
    expect(replies()).toEqual([ASK_ENGINE_TURN_COPY.line.engine]);
  });

  it('a picked engine idea is a turn drawn as that chip', async () => {
    effects.connection = { phase: 'connected', worker: { ...status, imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' } }, needsReconnect: false };
    await run({ ...beach, words: [] }, false);
    generalImageSessionSetup.set({ ...remembered, allowImageServices: true, maxImageCostMicros: 2_000_000 });
    await settle();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'shadow' } });
    await settle();
    const row = document.querySelector<HTMLButtonElement>('[data-ask-job-row="shadow"]')!;
    fireEvent.click(row);
    await settle(20);
    expect(handOffs()).toHaveLength(1);
    expect(latestTurn()?.querySelector('[data-ask-turn-pill]')).not.toBeNull();
    expect(row.textContent).toContain(said(latestTurn()));
    expect(replies()).toEqual([ASK_ENGINE_TURN_COPY.line.engine]);
  });
});
