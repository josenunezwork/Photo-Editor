import { createRasterLayer } from '@/model/Layer';
import { useLibraryStore } from '@/state/libraryStore';
import { issueSubjectBackgroundCapabilityV1, type SubjectBackgroundCapabilityV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundCapability';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { findWholePhotoCropV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from './creativePartnerSubjectBackgroundCopy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { featherSelection, rasterizeRectangle } from '@/model/Selection';
import { createBlankDocument, type Document } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentGraphV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerCandidateAdapterV1, CreativePartnerCandidateAdapterDependenciesV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import type { ProjectContextTicketV1 } from '@/lib/library/creativeContinuityDb';
import { creativeAssignmentSourceFixtureV1, projectContextMaterialFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativePartnerCanvasSessionV1, type CreativePartnerCanvasDependenciesV1 } from './creativePartnerCanvasHost';
import type { CreativePartnerCanvasSessionV1 } from './creativePartnerCanvasTypes';
import { clearAskMarkedArea, resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { noteAskAreaBrushStroke, readAskAreaBrushUse } from '@/ui/automation/agentRun/creative/partner/area/askAreaBrushObject';
import { waitForStateUnderLoad as waitForState } from '@/test/waitForUnderLoad';

const mocked = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@/ui/canvas/agent/creativePartnerCandidateAdapter', () => ({ createCreativePartnerCandidateAdapterV1: mocked.create }));
const subjectCutout = vi.hoisted(() => ({ compute: vi.fn() }));
/** The on-device people check runs in a worker jsdom does not have. */
const peopleCheck = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', async original => ({ ...await original<object>(), runPeopleCheckWorker: peopleCheck.run }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ computeSubjectCutout: subjectCutout.compute }));
const sessions: CreativePartnerCanvasSessionV1[] = [];
beforeEach(() => { peopleCheck.run.mockReset().mockResolvedValue('clear'); });
afterEach(() => { for (const session of sessions.splice(0)) session.dispose(); resetAskAreaState(); vi.clearAllMocks(); });

function fixture(width = 9, height = 5, deferPreparation = false) {
  const document = createBlankDocument(width, height);
  const source = { ...creativeAssignmentSourceFixtureV1(), documentId: document.id, revision: document.revision, width, height };
  let candidateDeps: CreativePartnerCandidateAdapterDependenciesV1 | null = null;
  let frame: CreativeAssignmentFrameV1 | null = null;
  let originalReview: CreativeAssignmentPublicationReviewV1 | null = null;
  let frameSerial = 0;
  const retained = new Map<string, { attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1 }>();
  const rendered = (attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1) => {
    frame = { attempt, branchId: draft.branchId, frameId: `native-frame-${++frameSerial}`, graphDigest: draft.graphDigest, quality: 'exact' as const, renderGeneration: frameSerial };
    const evidence: CreativeAssignmentEvidenceV1[] = [{ evidenceId: 'native-proof', binding: {
      attempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: frame.frameId, renderGeneration: frameSerial, quality: 'exact' as const, contextManifestDigest: candidateDeps?.capturePublicationContext?.(attempt, draft)?.manifestDigest ?? null,
    }, clauseIds: [], channel: 'mechanical' as const, kind: 'whole-photo-exact' as const, status: 'proven' as const, proofDigest: 'd'.repeat(64), reason: null }];
    if (draft.graph.regions.length) evidence.push({ ...evidence[0]!, evidenceId: 'native-region-proof', channel: 'mechanical', kind: 'preserve-complement', status: 'proven', proofDigest: 'd'.repeat(64), reason: null });
    return { code: 'draft-ready' as const, draft, frame, evidence };
  };
  const adapter: CreativePartnerCandidateAdapterV1 = {
    inspectAcceptedRegion: vi.fn<CreativePartnerCandidateAdapterV1['inspectAcceptedRegion']>(() => ({ code: 'refused', reason: 'stale-region' })),
    readOnlyKeptGraph: () => null,
    prepareManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    acceptManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    admitDraftGraph: vi.fn<CreativePartnerCandidateAdapterV1['admitDraftGraph']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    captureProviderImage: vi.fn<CreativePartnerCandidateAdapterV1['captureProviderImage']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    captureComparison: vi.fn<CreativePartnerCandidateAdapterV1['captureComparison']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    getSource: () => source, isFrameCurrent: candidate => candidate === frame,
    maskHidesPhoto: false, getSubjectBackgroundCapability: () => undefined,
    adoptLocalSubjectBackground: vi.fn<CreativePartnerCandidateAdapterV1['adoptLocalSubjectBackground']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    adoptRegion: vi.fn<CreativePartnerCandidateAdapterV1['adoptRegion']>(async () => ({ code: 'refused', reason: 'unsupported' })), releaseRegion: vi.fn(),
    freezeProtection: vi.fn<CreativePartnerCandidateAdapterV1['freezeProtection']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    releaseProtection: vi.fn<CreativePartnerCandidateAdapterV1['releaseProtection']>(() => false),
    native: {
      prepare: vi.fn<CreativePartnerCandidateAdapterV1['native']['prepare']>(async (attempt, draft) => {
        retained.set(draft.branchId, { attempt, draft }); return rendered(attempt, draft);
      }),
      show: vi.fn<CreativePartnerCandidateAdapterV1['native']['show']>(async (attempt, branchId) => {
        const held = retained.get(branchId);
        return held?.attempt === attempt ? rendered(attempt, held.draft) : { code: 'refused', reason: 'stale-attempt' };
      }), dismissPreview: vi.fn(), release: vi.fn(), isCurrent: () => true,
    },
    preparePublicationReview: vi.fn<CreativePartnerCandidateAdapterV1['preparePublicationReview']>((attempt, branchId) => {
      if (!frame || attempt !== frame.attempt) return { code: 'refused', reason: 'stale-attempt' };
      originalReview = { reviewId: 'native-review', source, branchId, graphDigest: frame.graphDigest, finalFrameId: frame.frameId,
        proofDigests: ['d'.repeat(64)], destination: 'active-document', count: 1 };
      return originalReview;
    }),
    keep: vi.fn<CreativePartnerCandidateAdapterV1['keep']>(async review => ({ code: 'refused', reason: 'publication-refused', reviewId: review.reviewId })),
    dismissPreview: vi.fn(() => true), recoveryRequired: () => false, dispose: vi.fn(),
    sourceIsCurrent: () => true, audition: vi.fn<CreativePartnerCandidateAdapterV1['audition']>(() => ({ code: 'refused', reason: 'unsupported' })),
  };
  mocked.create.mockImplementation(async (deps: CreativePartnerCandidateAdapterDependenciesV1) => { candidateDeps = deps; return adapter; });
  const environment = { document, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer: {} as Compositor, documentEpoch: 0, contextGeneration: 1 };
  let admissionAvailable = true;
  const runtimeInvalidationListeners = new Set<() => void>();
  useEditorStore.setState({ document });
  const ports: CreativePartnerCanvasDependenciesV1 = { deferPreparation, readEnvironment: () => admissionAvailable ? { ...environment } : null,
    previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })), previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })), awaitDisplayedTransientFrame: vi.fn(async () => null),
    liveFrame: () => null, markDirty: vi.fn(), requestRegion: vi.fn(async () => null), previewRegion: vi.fn(),
    subscribeRuntimeInvalidation: listener => { runtimeInvalidationListeners.add(listener); return () => { runtimeInvalidationListeners.delete(listener); }; } };
  const session = createCreativePartnerCanvasSessionV1(ports); sessions.push(session);
  const ready = async () => {
    expect(await session.admitSource(document)).toEqual({ code: 'admitted' });
    expect(session.client.dispatch({ type: 'submit', text: 'Warmer overall', context: session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(session.client.getView().publicationReview).not.toBeNull());
    return session.client.getView().publicationReview!;
  };
  return { session, adapter, document, environment, ready, ports, deps: () => candidateDeps,
    loseContext: () => { for (const listener of [...runtimeInvalidationListeners]) listener(); },
    setAdmissionAvailable: (value: boolean) => { admissionAvailable = value; }, originalReview: () => originalReview };
}

it('readmits the exact same photo over a restored draft and retires that draft’s Keep review', async () => {
  const f = fixture();
  const retired = await f.ready();
  expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
  expect(f.session.client.getView()).toMatchObject({ sourceStatus: 'current', currentDraft: null, publicationReview: null });
  expect(await f.session.keep(retired)).toMatchObject({ code: 'refused', reason: 'stale-frame' });
  expect(f.adapter.keep).not.toHaveBeenCalled();
  expect(f.session.client.dispatch({ type: 'submit', text: 'Cooler overall', context: f.session.client.getView().inputContext })).toMatchObject({ code: 'accepted' });
  await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
  expect(f.session.client.getView().publicationReview?.finalFrameId).not.toBe(retired.finalFrameId);
});

it('prepares a mark removal on the device when the model route is selected', async () => {
  const f = fixture();
  const prepare = vi.fn(async () => 'ready' as const);
  f.adapter.prepareMarkRemoval = prepare;
  expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
  f.session.provider.setRoute('model');
  expect(f.session.provider.getView().route).toBe('model');
  expect(f.session.client.dispatch({ type: 'submit', text: 'remove the watermark', context: f.session.client.getView().inputContext }).code).toBe('accepted');
  await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
  expect(prepare).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ origin: 'local' }),
    expect.objectContaining({ target: 'watermark' }), expect.any(AbortSignal), null, null, false);
  expect(f.session.client.getView().currentDraft?.graph.operations[0]).toMatchObject({ kind: 'mark-removal' });
  expect(f.adapter.captureProviderImage).not.toHaveBeenCalled();
});

it('drafts the named corner logo repair while preserving the rest of the locker photo', async () => {
  const f = fixture();
  const prepare = vi.fn(async () => 'ready' as const);
  f.adapter.prepareMarkRemoval = prepare;
  await f.session.admitSource(f.document);
  const before = useEditorStore.getState();
  const text = 'Remove the little logo in the bottom right. Keep the rest of the locker photo exactly the same.';
  expect(f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext }).code).toBe('accepted');
  await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
  expect(prepare).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ origin: 'local' }),
    { target: 'logo', corner: 'bottom-right', cornerOnly: true, red: false, supported: true }, expect.any(AbortSignal), null, null, false);
  expect(f.session.client.getView().currentDraft?.graph.operations).toMatchObject([{ kind: 'mark-removal' }]);
  expect(f.adapter.captureProviderImage).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
});

it.each([
  ['Remove the blue Acme badge in the bottom-right corner of the photo', 'not-isolated', 'mark-removal-not-isolated', 1],
  ['Remove the logo in the bottom-right corner', 'unavailable', 'unsupported', 1],
  ['Remove the logo from the product', 'not-isolated', 'unsupported', 0],
] as const)('reports the removal outcome for “%s”', async (text, preparation, refusal, calls) => {
  const f = fixture();
  const prepare = vi.fn(async () => preparation);
  f.adapter.prepareMarkRemoval = prepare;
  await f.session.admitSource(f.document);
  f.session.provider.setRoute('model');
  expect(f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext }).code).toBe('accepted');
  await waitForState(() => expect(f.session.client.getView().refusal).toBe(refusal));
  expect(prepare).toHaveBeenCalledTimes(calls);
  expect(f.adapter.captureProviderImage).not.toHaveBeenCalled();
  expect(f.session.client.getView().publicationReview).toBeNull();
});

it('keeps a compound native draft available when a logo step requires a separate repair', async () => {
  const f = fixture();
  const prepare = vi.fn(async () => 'ready' as const);
  f.adapter.prepareMarkRemoval = prepare;
  await f.session.admitSource(f.document);
  const text = 'Remove the small logo, warm it and darken the background';
  expect(f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext }).code).toBe('accepted');
  await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
  expect(prepare).not.toHaveBeenCalled();
  expect(f.session.client.getView().currentDraft?.graph.operations).toEqual([
    expect.objectContaining({ kind: 'temperature' }),
  ]);
  expect(f.session.client.getView().brief?.clauses).toContainEqual(expect.objectContaining({
    wording: 'Remove the small logo', support: 'unsupported',
  }));
});

it.each(['Remove this text', 'Remove this', 'Remove this and keep everything else unchanged'])('prepares a brushed removal locally for “%s”', async text => {
  const f = fixture(20, 10);
  const prepare = vi.fn<NonNullable<CreativePartnerCandidateAdapterV1['prepareMarkRemoval']>>(async () => 'ready');
  f.adapter.prepareMarkRemoval = prepare;
  f.session.provider.setRoute('model');
  await f.session.admitSource(f.document);
  const { id, revision, width, height } = f.document;
  const mask = new Float32Array(width * height);
  mask.fill(1, 43, 49);
  setAskMarkedArea({ documentId: id, revision, width, height }, mask);
  expect(f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext }).code).toBe('accepted');
  await waitForState(() => expect(f.session.client.getView().currentDraft?.graph.operations).toMatchObject([{ kind: 'mark-removal' }]));
  expect(prepare).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ origin: 'local' }), expect.objectContaining({ supported: true }),
    expect.any(AbortSignal), Uint8Array.from(mask, value => value * 255), null, false,
  );
  expect(f.session.client.getView().currentDraft?.graph.regions).toEqual([]);
  expect(f.adapter.captureProviderImage).not.toHaveBeenCalled();
});

it('records that a brushed repair used the stroke exactly, so the outline shows the stroke', async () => {
  const f = fixture(20, 10);
  f.adapter.prepareMarkRemoval = vi.fn<NonNullable<CreativePartnerCandidateAdapterV1['prepareMarkRemoval']>>(async () => 'ready');
  await f.session.admitSource(f.document);
  const { id, revision, width, height } = f.document;
  const mask = new Float32Array(width * height).fill(1, 43, 49);
  const object = new Float32Array(width * height).fill(1, 40, 60);
  const resolve = vi.fn(async () => object);
  noteAskAreaBrushStroke(mask, width, height, resolve);
  setAskMarkedArea({ documentId: id, revision, width, height }, mask);
  expect(f.session.client.dispatch({ type: 'submit', text: 'Remove this', context: f.session.client.getView().inputContext }).code).toBe('accepted');
  await waitForState(() => expect(f.session.client.getView().currentDraft?.graph.operations).toMatchObject([{ kind: 'mark-removal' }]));
  expect(readAskAreaBrushUse(mask)).toBe('stroke');
  expect(f.adapter.prepareMarkRemoval).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.any(AbortSignal),
    Uint8Array.from(mask, value => value * 255), null, false);
});

it('withdraws an in-flight brushed repair when the marked area is cleared', async () => {
  const f = fixture(20, 10);
  f.adapter.prepareMarkRemoval = vi.fn<NonNullable<CreativePartnerCandidateAdapterV1['prepareMarkRemoval']>>(
    async () => { clearAskMarkedArea(f.document); return 'ready'; },
  );
  await f.session.admitSource(f.document);
  const { id, revision, width, height } = f.document;
  const mask = new Float32Array(width * height).fill(1, 43, 49);
  setAskMarkedArea({ documentId: id, revision, width, height }, mask);
  expect(f.session.client.dispatch({ type: 'submit', text: 'Remove this', context: f.session.client.getView().inputContext }).code).toBe('accepted');
  await waitForState(() => expect(f.session.client.getView().refusal).toBe('stale-region'));
  expect(f.adapter.prepareMarkRemoval).toHaveBeenCalledOnce();
  expect(f.adapter.native.prepare).not.toHaveBeenCalled();
});

describe('source-bound subject proposals through the canvas host', () => {
  it.each(['Put it on white', 'Put it on a white backdrop', 'Place the lockers on white', 'Cut out the lockers'])(
    'uses the confirmed subject for “%s” after a minor portrait asks for an area', async text => {
      const width = 64, height = 64;
      const f = fixture(width, height);
      const person = (i: number) => i % width >= 44 && i % width < 52 && i >= 12 * width && i < 30 * width;
      const product = (i: number) => i % width >= 8 && i % width < 37 && i >= 15 * width && i < 49 * width;
      const alpha = Uint8Array.from({ length: width * height }, (_, i) => person(i) ? 255 : 0);
      const data = new Uint8Array(width * height * 4);
      for (let i = 0; i < alpha.length; i++) {
        data.set(person(i) || product(i) ? [68, 91, 150, 255]
          : i % width < 32 ? [141, 109, 53, 255] : [65, 40, 113, 255], i * 4);
      }
      f.environment.renderer = { captureCompositeSample: () => ({ width, height, data }),
        deepColorReadbackSupported: () => false } as unknown as Compositor;
      subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait', faceGrid: { grid: new Float32Array(256 * 256) } });
      let capability: SubjectBackgroundCapabilityV1 | undefined;
      vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
        const region: CreativeAssignmentRegionV1 = { regionId: 'confirmed-background', acceptanceId: 'confirmed-acceptance',
          source: attempt.source, referenceBranchId: 'source-branch', referenceFrameId: 'source-frame',
          width, height, mapping: 'identity-v1', maskGeneration: 0, provenance: 'local-match', polarity: 'edit-inside',
          maskDigest: reviewedSelectionAlpha8DigestV1(width, height, alpha8)! };
        capability = issueSubjectBackgroundCapabilityV1(attempt, [region])!;
        return { code: 'accepted', region, capability };
      });
      f.adapter.getSubjectBackgroundCapability = () => capability;
      const prepareMarkRemoval = vi.fn(async () => 'ready' as const);
      f.adapter.prepareMarkRemoval = prepareMarkRemoval;
      await f.session.admitSource(f.document);
      const send = () => f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext });
      expect(send().code).toBe('accepted');
      await waitForState(() => expect(f.session.client.getView().reply).toMatchObject({
        kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject,
      }));
      expect(f.adapter.adoptLocalSubjectBackground).not.toHaveBeenCalled();
      setAskMarkedArea({ documentId: f.document.id, revision: f.document.revision, width, height },
        Float32Array.from(alpha, (_, i) => product(i) ? 1 : 0));
      expect(send().code).toBe('accepted');
      await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
      expect(f.session.client.getView().currentDraft?.graph.operations).toMatchObject([{
        kind: 'color-fill', opacityPermille: 1000, transparentPermille: text.startsWith('Cut out') ? 1000 : 0,
        scope: { kind: 'region', regionId: 'confirmed-background' },
      }]);
      expect(prepareMarkRemoval).not.toHaveBeenCalled();
      const [binding] = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls[0]!;
      const keepMask = await binding.forKeep!(new AbortController().signal);
      for (const mask of [binding.alpha8, keepMask]) {
        expect(mask).toEqual(Uint8Array.from(alpha, (_, i) => product(i) ? 0 : 255));
      }
    },
  );

  // After a crop the one photo layer is larger than the canvas, which the adapter reports as S4, like a layered photo.
  // A layered photo (one kept Ask edit adds a layer) is found from what it shows, so the next ordinary request works.
  it.each([1, 2])('finds the product for "make the background white" on an S4 photo of %i layer(s)', async layers => {
    const width = 64, height = 64, f = fixture(width, height);
    const product = (i: number) => i % width >= 14 && i % width < 50 && i >= 15 * width && i < 49 * width;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set(product(i) ? [68, 91, 150, 255] : [141, 109, 53, 255], i * 4);
    f.environment.renderer = { captureCompositeSample: () => ({ width, height, data }), deepColorReadbackSupported: () => false } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha: Uint8Array.from({ length: width * height }, (_, i) => product(i) ? 255 : 0), method: 'plain-background' });
    if (layers === 2) {
      const document = { ...f.document, layers: [...f.document.layers, createRasterLayer({ id: 'above', name: 'Above', width, height })] };
      f.environment.document = document; useEditorStore.setState({ document });
    }
    f.adapter.getSource = (source => () => source)({ ...f.adapter.getSource(), sourceTier: 'S4' as const });
    await f.session.admitSource(f.environment.document!);
    f.session.client.dispatch({ type: 'submit', text: 'make the background white', context: f.session.client.getView().inputContext });
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    await waitForState(() => expect(f.adapter.adoptLocalSubjectBackground).toHaveBeenCalled());
  });

  it.each(['make the background white', 'remove the background', 'make the product red', 'remove the logo'])('refuses "%s" on a photo whose mask hides part of it, without looking for a subject', async text => {
    const f = fixture(64, 64); Object.assign(f.adapter, { maskHidesPhoto: true });
    await f.session.admitSource(f.environment.document!);
    f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext });
    await waitForState(() => expect(f.session.client.getView().refusal).toBe('mask-hides-photo'));
    expect(f.adapter.adoptLocalSubjectBackground).not.toHaveBeenCalled();
  });

  it('puts the object a brush stroke points at on white, and records that the edit used the object', async () => {
    const width = 64, height = 64;
    const f = fixture(width, height);
    const product = (i: number) => i % width >= 8 && i % width < 37 && i >= 15 * width && i < 49 * width;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set(product(i) ? [68, 91, 150, 255] : [141, 109, 53, 255], i * 4);
    f.environment.renderer = { captureCompositeSample: () => ({ width, height, data }),
      deepColorReadbackSupported: () => false } as unknown as Compositor;
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
      const region: CreativeAssignmentRegionV1 = { regionId: 'brushed-background', acceptanceId: 'brushed-acceptance',
        source: attempt.source, referenceBranchId: 'source-branch', referenceFrameId: 'source-frame',
        width, height, mapping: 'identity-v1', maskGeneration: 0, provenance: 'local-match', polarity: 'edit-inside',
        maskDigest: reviewedSelectionAlpha8DigestV1(width, height, alpha8)! };
      capability = issueSubjectBackgroundCapabilityV1(attempt, [region])!;
      return { code: 'accepted', region, capability };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    await f.session.admitSource(f.document);
    // A rough stroke across the middle of the product.
    const stroke = Float32Array.from({ length: width * height }, (_, i) => i % width >= 16 && i % width < 28 && i >= 28 * width && i < 34 * width ? 1 : 0);
    const object = Float32Array.from({ length: width * height }, (_, i) => product(i) ? 1 : 0);
    noteAskAreaBrushStroke(stroke, width, height, async () => object);
    setAskMarkedArea({ documentId: f.document.id, revision: f.document.revision, width, height }, stroke);
    expect(f.session.client.dispatch({ type: 'submit', text: 'Put it on white', context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    expect(readAskAreaBrushUse(stroke)).toBe('object');
    const [binding] = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls[0]!;
    expect(binding.alpha8).toEqual(Uint8Array.from(object, value => value ? 0 : 255));
  });

  it.each([
    'No, keep the lockers, not the woman',
    'The lockers are the product, put them on white instead',
  ])('binds replacement refinement separately and retargets a corrected subject (%s)', async correction => {
    const f = fixture(60, 40);
    const source = { ...f.adapter.getSource(), sourceTier: 'S1' as const };
    f.adapter.getSource = () => source;
    const pixels = (width: number, height: number) => {
      const data = new Uint8Array(width * height * 4);
      for (let y = height / 4; y < height * 3 / 4; y++) {
        for (let x = width / 3; x < width * 2 / 3; x++) data.set([60, 82, 170, 255], (y * width + x) * 4);
      }
      return { width, height, data };
    };
    f.environment.renderer = { deepColorReadbackSupported: () => false,
      captureCompositeSample: (_document: Document, edge: number) => edge === 1500 ? pixels(30, 20) : pixels(60, 40),
    } as unknown as Compositor;
    const regions: CreativeAssignmentRegionV1[] = [];
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
      const index = regions.length;
      const region: CreativeAssignmentRegionV1 = { regionId: `background-region-${index}`, acceptanceId: `background-acceptance-${index}`,
        source: attempt.source, referenceBranchId: 'source-branch', referenceFrameId: 'source-frame',
        width: source.width, height: source.height, mapping: 'identity-v1', maskGeneration: 0,
        maskDigest: reviewedSelectionAlpha8DigestV1(source.width, source.height, alpha8)!,
        provenance: 'local-match', polarity: 'edit-inside' };
      regions.push(region);
      capability = issueSubjectBackgroundCapabilityV1(attempt, regions)!;
      return { code: 'accepted', region, capability };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
    const send = (text: string) => f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext });
    expect(send('Darken the background').code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    expect({ draft: f.session.client.getView().currentDraft !== null,
      reply: f.session.client.getView().reply, adopted: regions.length }).toMatchObject({ draft: true, adopted: 1 });
    expect(send('Make the background pure white').code).toBe('accepted');
    await waitForState(() => expect(f.adapter.adoptLocalSubjectBackground).toHaveBeenCalledTimes(2));
    expect(regions[1]!.maskDigest).toBe(regions[0]!.maskDigest);
    const latest = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls[1]![0];
    expect(latest.forKeep).toEqual(expect.any(Function));
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));

    const { width, height } = f.document;
    const previousMark = new Float32Array(width * height);
    for (let y = 8; y < 20; y++) previousMark.fill(1, y * width + 39, y * width + 54);
    const markBinding = { documentId: f.document.id, revision: f.document.revision, width, height };
    setAskMarkedArea(markBinding, previousMark);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(send(correction).code).toBe('accepted');
      await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
      expect(f.session.client.getView().reply).toMatchObject({ kind: 'hint', reason: 'needs-area' });
      expect(regions).toHaveLength(2);
    }

    const marked = new Float32Array(width * height);
    for (let y = 5; y < 30; y++) marked.fill(1, y * width + 5, y * width + 31);
    setAskMarkedArea(markBinding, marked);
    expect(send(correction).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().currentDraft?.graph.operations).toEqual([
      expect.objectContaining({ kind: 'color-fill', scope: { kind: 'region', regionId: 'background-region-2' } }),
    ]));
    const binding = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls[2]![0];
    expect(binding.alpha8[10 * width + 10]).toBe(0);
    expect(binding.alpha8[0]).toBe(255);
    expect(await binding.forKeep!(new AbortController().signal)).toEqual(binding.alpha8);
    expect(useEditorStore.getState().document).toBe(f.document);
  });

  it.each([false, true])('darkens the background around separately protected lettering, marked = %s', async marked => {
    const width = 40, height = 30;
    const f = fixture(width, height);
    const alpha = new Uint8Array(width * height);
    for (let y = 5; y < 25; y++) alpha.fill(255, y * width + 10, y * width + 30);
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < alpha.length; i++) data.set(alpha[i] ? [90, 110, 130, 255] : [235, 235, 235, 255], i * 4);
    data.set([151, 36, 24, 255], (4 * width + 4) * 4);
    f.environment.renderer = { captureCompositeSample: () => ({ width, height, data }),
      deepColorReadbackSupported: () => false } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
      const region = { regionId: 'lettering-bg', acceptanceId: 'lettering-bg-acceptance', source: attempt.source,
        referenceBranchId: 'lettering-source', referenceFrameId: 'lettering-frame', width, height,
        mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(width, height, alpha8)!,
        provenance: 'local-match' as const, polarity: 'edit-inside' as const };
      capability = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    await f.session.admitSource(f.document);
    if (marked) {
      const lettering = new Float32Array(width * height);
      for (let y = 2; y < 8; y++) lettering.fill(1, y * width + 2, y * width + 8);
      setAskMarkedArea({ documentId: f.document.id, revision: f.document.revision, width, height }, lettering);
    }
    const text = 'Darken the background without changing the mailbox or the lettering';
    const before = useEditorStore.getState();
    f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext });
    if (!marked) {
      await waitForState(() => expect(f.session.client.getView().reply).toMatchObject({
        kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.protectLettering,
      }));
      expect(f.session.client.getView().currentDraft).toBeNull();
      expect(f.adapter.adoptLocalSubjectBackground).not.toHaveBeenCalled();
    } else {
      await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
      expect(f.session.client.getView().currentDraft?.graph.operations).toMatchObject([
        { kind: 'exposure', exposureMilliEv: -350, scope: { kind: 'region', regionId: 'lettering-bg' } },
      ]);
      const admitted = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls[0]![0];
      for (const mask of [admitted.alpha8, await admitted.forKeep?.(new AbortController().signal)]) {
        expect(mask?.[15 * width + 18]).toBe(0);
        expect(mask?.[4 * width + 4]).toBe(0);
        expect(mask?.[4 * width + 5]).toBe(255);
        expect(mask?.[1 * width + 38]).toBe(255);
      }
    }
    expect(f.adapter.captureProviderImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it.each([false, true])('keeps the matching square and drafts both listing edits with a confirmed subject = %s', async confirmed => {
    const side = 40;
    const f = fixture(side, side);
    const inside = (index: number) => index % side >= 10 && index % side < 30 && index >= 5 * side && index < 35 * side;
    const alpha = Uint8Array.from({ length: side * side }, (_, index) => inside(index) ? 255 : 0);
    const data = new Uint8Array(side * side * 4);
    for (let index = 0; index < alpha.length; index++) data.set(inside(index) ? [90, 110, 130, 255] : [240, 240, 240, 255], index * 4);
    f.environment.renderer = { captureCompositeSample: () => ({ width: side, height: side, data }),
      deepColorReadbackSupported: () => false } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    const admittedRegions: CreativeAssignmentRegionV1[] = [];
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8, target }) => {
      const region = { regionId: `${target}-region`, acceptanceId: `${target}-acceptance`, source: attempt.source,
        referenceBranchId: 'listing-source', referenceFrameId: 'listing-frame', width: side, height: side,
        mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(side, side, alpha8)!,
        provenance: 'local-match' as const, polarity: 'edit-inside' as const };
      admittedRegions.push(region);
      capability = issueSubjectBackgroundCapabilityV1(attempt, admittedRegions) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    await f.session.admitSource(f.document);
    if (confirmed) {
      setAskMarkedArea({ documentId: f.document.id, revision: f.document.revision, width: side, height: side },
        Float32Array.from(alpha, value => value / 255));
    }
    const before = useEditorStore.getState();
    const text = 'Make it a 40 × 40 square, turn the background white, and brighten the locker a little.';
    expect(f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    const view = f.session.client.getView();
    expect(view.brief?.clauses.map(clause => clause.support)).toEqual(['executable', 'executable']);
    expect(view.currentDraft?.graph.operations).toMatchObject([
      { kind: 'color-fill', redByte: 255, greenByte: 255, blueByte: 255, scope: { kind: 'region', regionId: 'background-region' } },
      { kind: 'exposure', exposureMilliEv: 120, scope: { kind: 'region', regionId: 'subject-region' } },
    ]);
    const calls = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls;
    expect(calls[0]?.[0].alpha8[20 * side + 20]).toBe(0);
    expect(calls[1]?.[0].alpha8[0]).toBe(0);
    expect(calls[1]?.[0].alpha8[20 * side + 20]).toBe(255);
    expect(f.adapter.captureProviderImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it.each(['single', 'compound', 'measured'] as const)('preserves the finish exclusion and admits each %s step in order', async kind => {
    const width = 40, height = 30;
    const f = fixture(width, height);
    const blue = [55, 97, 164, 255], silver = [150, 154, 159, 255];
    const inSubject = (i: number) => i % width >= 10 && i % width < 30 && i >= 5 * width && i < 25 * width;
    const handle = (i: number) => i % width >= 23 && i % width < 26 && i >= 12 * width && i < 18 * width;
    const detachedMark = (i: number) => i % width >= 2 && i % width < 7 && i >= width && i < 5 * width;
    const alpha = Uint8Array.from({ length: width * height }, (_, i) => inSubject(i) || detachedMark(i) ? 255 : 0);
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < alpha.length; i++) {
      data.set(handle(i) ? silver : inSubject(i) || detachedMark(i) ? blue : [235, 235, 235, 255], i * 4);
    }
    f.environment.renderer = { captureCompositeSample: () => ({ width, height, data }),
      deepColorReadbackSupported: () => false } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    const admittedRegions: CreativeAssignmentRegionV1[] = [];
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8, target }) => {
      const area = target === 'subject' ? 'recolor' : target;
      const region = { regionId: `${area}-region`, acceptanceId: `${area}-acceptance`, source: attempt.source,
        referenceBranchId: 'recolor-source', referenceFrameId: 'recolor-frame', width, height,
        mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(width, height, alpha8)!,
        provenance: 'local-match' as const, polarity: 'edit-inside' as const };
      admittedRegions.push(region);
      capability = issueSubjectBackgroundCapabilityV1(attempt, admittedRegions) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    await f.session.admitSource(f.document);
    const before = useEditorStore.getState();
    const finish = kind === 'measured' ? '#0c1530' : 'forest green';
    const text = kind === 'compound' ? 'Recolor the blue locker forest green and darken the background, but keep the handles silver'
      : `Recolor the blue locker ${finish}, keeping the handles silver`;
    expect(f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    const admitted = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls[0]![0];
    expect(admitted.alpha8[15 * width + 15]).toBe(255);
    expect(admitted.alpha8[15 * width + 24]).toBe(0);
    expect(admitted.alpha8[3 * width + 4]).toBe(0);
    const keepAlpha = await admitted.forKeep?.(new AbortController().signal) ?? admitted.alpha8;
    for (const mask of [admitted.alpha8, keepAlpha]) {
      expect(mask.filter((coverage, i) => coverage !== 0 && (handle(i) || detachedMark(i)))).toHaveLength(0);
    }
    const view = f.session.client.getView();
    expect(view.currentDraft?.graph.operations).toEqual([
      expect.objectContaining({ kind: kind === 'measured' ? 'recolor' : 'color-range', scope: { kind: 'region', regionId: 'recolor-region' } }),
      ...(kind === 'compound' ? [
        expect.objectContaining({ kind: 'exposure', exposureMilliEv: -350, scope: { kind: 'region', regionId: 'background-region' } }),
      ] : []),
    ]);
    if (kind === 'compound') {
      const background = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls[1]![0];
      expect(background.alpha8[15 * width + 24]).toBe(0);
      expect(view.brief?.clauses.map(clause => clause.wording)).toEqual([
        'Recolor the blue locker forest green but keep the handles silver', 'darken the background',
      ]);
    } else {
      expect(view.brief?.clauses.map(clause => clause.wording)).toEqual([text]);
      expect(view.reply).toMatchObject({ kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.surfaceRecolored(finish) });
      const initialOperation = view.currentDraft?.graph.operations[0];
      for (const followUp of [`a deeper, more saturated ${finish}`, `a lighter ${finish}`]) {
        const current = f.session.client.getView();
        const context = current.inputContext;
        if (!context) throw new Error('A checked recolour draft must admit steering.');
        expect(f.session.client.dispatch({ type: 'steer', text: followUp, context }).code).toBe('accepted');
        await waitForState(() => {
          const steered = f.session.client.getView();
          expect(steered.reply).toMatchObject({ kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.surfaceRecolored(followUp) });
          expect(steered.publicationReview).not.toBeNull();
          expect(steered.currentDraft?.graph.regions).toEqual(view.currentDraft?.graph.regions);
          expect(steered.currentDraft?.graph.operations).toEqual([expect.objectContaining({
            kind: initialOperation?.kind, instanceId: initialOperation?.instanceId, scope: initialOperation?.scope,
          })]);
          expect(steered.currentDraft?.graph.operations[0]).not.toEqual(initialOperation);
        });
      }
      if (kind === 'measured') {
        const steer = async (text: string) => {
          const context = f.session.client.getView().inputContext!;
          expect(f.session.client.dispatch({ type: 'steer', text, context }).code).toBe('accepted');
          await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
          return f.session.client.getView().currentDraft?.graph.operations[0];
        };
        const palette = await steer('navy instead');
        expect(palette).toMatchObject({ kind: 'recolor', amountPermille: 1000 });
        expect(palette).not.toEqual(initialOperation);
        const softerPalette = await steer('much less');
        expect(softerPalette).toEqual({ ...palette, amountPermille: 400 });
        expect(await steer('undo that')).toEqual(palette);
        expect(await steer('much less')).toEqual(softerPalette);
        const newPalette = await steer('olive instead');
        expect(newPalette).toMatchObject({ kind: 'recolor', amountPermille: 400, scope: palette?.scope });
        expect(newPalette).not.toEqual(softerPalette);
        expect(await steer('much less')).toEqual({ ...newPalette, amountPermille: 160 });
        expect(await steer('undo that')).toEqual(newPalette);
        expect(await steer('undo that')).toEqual(softerPalette);
      }
      const revisedDraft = f.session.client.getView();
      if (!revisedDraft.inputContext) throw new Error('A checked recolour draft must admit steering.');
      const changedMark = Float32Array.from(alpha, (_, i) => detachedMark(i) || (inSubject(i) && i % width < 19) ? 1 : 0);
      setAskMarkedArea({ documentId: f.document.id, revision: f.document.revision, width, height }, changedMark);
      const retarget = `a deeper ${finish}`;
      expect(f.session.client.dispatch({ type: 'steer', text: retarget, context: revisedDraft.inputContext }).code).toBe('accepted');
      await waitForState(() => expect(f.session.client.getView().brief?.clauses).toContainEqual(
        expect.objectContaining({ wording: retarget, support: 'needs-target' }),
      ));
      expect(f.adapter.adoptLocalSubjectBackground).toHaveBeenCalledTimes(1);
    }
    expect(f.adapter.keep).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  describe('an everyday object named in the words', () => {
    const width = 60, height = 40;
    type Box = Readonly<{ at: readonly [left: number, top: number, right: number, bottom: number]; rgb: readonly [number, number, number] }>;
    const BOTTLE: Box = { at: [8, 4, 26, 36], rgb: [40, 140, 60] };
    const CHAIR: Box = { at: [42, 24, 52, 34], rgb: [190, 40, 40] };
    const LONE_CHAIR: Box = { at: [18, 8, 42, 34], rgb: [190, 40, 40] };
    const inside = ({ at: [left, top, right, bottom] }: Box, i: number) => i % width >= left && i % width < right && i >= top * width && i < bottom * width;
    /** Draws the objects on a plain backdrop; the cutout finds only `found`, as a real one can with a small second object. */
    const ask = async (text: string | null, drawn: readonly Box[], found: readonly Box[] = drawn.slice(0, 1), backdrop: (x: number, y: number) => readonly [number, number, number] = () => [238, 238, 238]) => {
      const f = fixture(width, height);
      const data = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i++) data.set([...(drawn.find(box => inside(box, i))?.rgb ?? backdrop(i % width, Math.floor(i / width))), 255], i * 4);
      f.environment.renderer = { captureCompositeSample: () => ({ width, height, data }), deepColorReadbackSupported: () => false } as unknown as Compositor;
      subjectCutout.compute.mockResolvedValue({ alpha: Uint8Array.from({ length: width * height }, (_, i) => found.some(box => inside(box, i)) ? 255 : 0), method: 'portrait' });
      let capability: SubjectBackgroundCapabilityV1 | undefined;
      const regions: CreativeAssignmentRegionV1[] = [];
      vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8, target }) => {
        const region = { regionId: `${target}-${regions.length}`, acceptanceId: `${target}-accepted-${regions.length}`, source: attempt.source,
          referenceBranchId: 'named-source', referenceFrameId: 'named-frame', width, height, mapping: 'identity-v1' as const, maskGeneration: 0,
          maskDigest: reviewedSelectionAlpha8DigestV1(width, height, alpha8)!, provenance: 'local-match' as const, polarity: 'edit-inside' as const };
        regions.push(region);
        capability = issueSubjectBackgroundCapabilityV1(attempt, regions) ?? undefined;
        return { code: 'accepted', region, capability: capability! };
      });
      f.adapter.getSubjectBackgroundCapability = () => capability;
      await f.session.admitSource(f.document);
      const submit = async (words = text!) => {
        const { currentDraft, inputContext: context, viewRevision } = f.session.client.getView();
        expect(f.session.client.dispatch(currentDraft ? { type: 'steer', text: words, context: context! } : { type: 'submit', text: words, context }).code).toBe('accepted');
        await waitForState(() => {
          const view = f.session.client.getView();
          expect(view.viewRevision).toBeGreaterThan(viewRevision);
          expect(['idle', 'awaiting-choice']).toContain(view.execution);
          expect(view.publicationReview !== null || view.reply !== null || view.refusal !== null).toBe(true);
        });
        const view = f.session.client.getView();
        expect(f.adapter.captureProviderImage).not.toHaveBeenCalled();
        return { view, operations: view.currentDraft?.graph.operations ?? [], adopted: vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls.map(call => call[0].alpha8) };
      };
      const clearThen = (words: string) => { clearAskMarkedArea(); return submit(words); };
      const again = async (marked: Box | Float32Array, words = text!) => {
        setAskMarkedArea({ documentId: f.document.id, revision: f.document.revision, width, height }, marked instanceof Float32Array ? marked : Float32Array.from({ length: width * height }, (_, i) => inside(marked, i) ? 1 : 0));
        return submit(words);
      };
      return { ...text === null ? { view: f.session.client.getView(), operations: [], adopted: [] } : await submit(), again, clearThen, adapter: f.adapter };
    };

    it.each(['make the chair blue', 'make the red chair blue', 'make the coffee teacup navy', 'make the bowl brighter', 'warm the clock'])('says which object it changed, and never that it was the one named: %s', async text => {
      const { view, operations } = await ask(text, [LONE_CHAIR]);
      expect(operations).toHaveLength(1);
      expect(operations[0]!.scope.kind).toBe('region');
      expect(view.reply).toMatchObject({ kind: 'draft', text: expect.stringMatching(/\bthe main product\b/u) });
      expect(view.reply!.text).not.toMatch(/\bchair\b|\bteacup\b|\bbowl\b|\bclock\b|\bMade it\b/u);
      expect(view.brief?.clauses.map(clause => clause.wording.toLowerCase())).toEqual([text]);
    });

    it.each(['make the chair blue', 'make the red chair blue', 'make the bowl navy', 'make the clock brighter', 'darken the sofa'])('asks which one when the photo shows two objects: %s', async text => {
      const { view, operations, adopted } = await ask(text, [BOTTLE, CHAIR]);
      expect(operations).toEqual([]);
      expect(adopted).toEqual([]);
      expect(view.reply).toMatchObject({ kind: 'hint', reason: 'needs-area' });
      expect(view.brief?.clauses).toMatchObject([{ support: 'needs-target' }]);
    });

    it('asks when the object it found is not the colour the words give', async () => {
      const { view, operations } = await ask('make the red chair blue', [BOTTLE]);
      expect(operations).toEqual([]);
      expect(view.reply).toMatchObject({ kind: 'hint', reason: 'needs-area' });
    });

    it('does not say it is done when only a detail of the object would change', async () => {
      // A white bowl with broth: only the dark strip has a hue to move.
      const { view, operations } = await ask('make the bowl blue', [{ at: [22, 10, 38, 14], rgb: [90, 30, 20] }, { ...LONE_CHAIR, rgb: [150, 150, 150] }], [LONE_CHAIR]);
      expect(operations).toEqual([]);
      expect(view.reply).toMatchObject({ kind: 'hint', reason: 'needs-area' });
    });

    it('does not say it is done when the change would not show', async () => {
      const { view, operations } = await ask('make the chair red', [{ ...LONE_CHAIR, rgb: [220, 38, 38] }]);
      expect(operations).toEqual([]);
      expect(view.reply?.kind).toBe('hint');
    });

    it.each([
      ['make the chair navy', 'chair', 'Made it navy.'],
      ['make the bowl brighter', 'bowl', 'Made the subject brighter, a little.'],
      ['warm the clock', 'clock', 'Made the subject warmer, +48%.'],
    ] as const)(
      'changes the object the person then clicks, and only that one: %s', async (text, noun, reply) => {
        const { view, operations, adopted, again } = await ask(text, [BOTTLE, CHAIR]);
        expect(operations).toEqual([]);
        expect(adopted).toEqual([]);
        expect(view.reply).toMatchObject({ kind: 'hint', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pickNamedObject(noun) });
        const picked = await again(CHAIR);
        expect(picked.operations).toHaveLength(1);
        expect(picked.adopted).toHaveLength(1);
        expect(picked.adopted[0]!.some((coverage, i) => coverage > 0 && !inside(CHAIR, i))).toBe(false);
        expect(picked.view.reply).toMatchObject({ kind: 'draft', text: reply });
        expect(picked.view.brief?.clauses).toMatchObject([{ wording: text, support: 'executable' }]);
      });

    it.each(['make the chair blue', 'brighten the chair', 'make the bowl blue', 'darken the sofa'])('never changes a person the photo shows, nor when it cannot check for one: %s', async text => {
      for (const check of [async () => 'detected', async () => { throw new Error('subject-cutout-unavailable'); }]) {
        peopleCheck.run.mockImplementation(check);
        const { view, operations, adopted } = await ask(text, [LONE_CHAIR]);
        expect(operations).toEqual([]);
        expect(adopted).toEqual([]);
        expect(view.reply).toMatchObject({ kind: 'hint', reason: 'needs-area' });
      }
    });

    it.each(['make the chair blue', 'brighten the chair', 'darken the chair', 'warm the chair', 'make the chair brighter', 'make the chair warmer'])(
      'changes only the clicked chair after a detected person made %s ask', async text => {
        peopleCheck.run.mockResolvedValue('detected');
        const { view, operations, adopted, again } = await ask(text, [BOTTLE, CHAIR]);
        expect(operations).toEqual([]);
        expect(adopted).toEqual([]);
        expect(view.reply).toMatchObject({ kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pickNamedObject('chair') });
        const picked = await again(CHAIR);
        expect(picked.operations.length).toBeGreaterThan(0);
        expect(picked.adopted).toHaveLength(1);
        expect(picked.adopted[0]!.some((coverage, i) => coverage > 0 && !inside(CHAIR, i))).toBe(false);
        expect(picked.adopted[0]!.some((coverage, i) => coverage > 200 && inside(CHAIR, i))).toBe(true);
        const regionId = picked.view.currentDraft?.graph.regions[0]?.regionId;
        expect(regionId).toBeDefined();
        expect(picked.operations.every(operation => operation.scope.kind === 'region' && operation.scope.regionId === regionId)).toBe(true);
      });

    it('asks on a busy backdrop for new names while keeping main names working with main replies everywhere', async () => {
      const busy = (x: number, y: number) => {
        const shade = (Math.floor(x / 4) * 37 + Math.floor(y / 3) * 53) % 200 + 30;
        return [shade, shade, shade] as const;
      };
      const sofa = await ask('warm the sofa', [LONE_CHAIR], [LONE_CHAIR], busy);
      expect(sofa.operations).toEqual([]);
      expect(sofa.view.reply).toMatchObject({ kind: 'hint', reason: 'needs-area' });
      // Main's names keep main's behaviour and replies on busy backdrops, several objects and people.
      peopleCheck.run.mockClear();
      const vase = await ask('warm the vase', [LONE_CHAIR], [LONE_CHAIR], busy);
      expect(vase.operations).toHaveLength(1);
      expect(vase.view.reply).toMatchObject({ kind: 'draft', text: 'Made the subject warmer, +48%.' });
      const bottle = await ask('warm the bottle', [LONE_CHAIR], [LONE_CHAIR], busy);
      expect(bottle.operations).toHaveLength(1);
      expect(bottle.view.reply).toMatchObject({ kind: 'draft', text: 'Made the subject warmer, +48%.' });
      peopleCheck.run.mockResolvedValue('detected');
      const mug = await ask('make the mug blue', [BOTTLE, CHAIR]);
      expect(mug.operations).toHaveLength(1);
      expect(mug.view.reply).toMatchObject({ kind: 'draft', text: 'Made it blue.' });
      expect(peopleCheck.run).not.toHaveBeenCalled();
    });

    it('edits a thin blue pen instead of taking it for a person', async () => {
      const PEN: Box = { at: [42, 20, 56, 22], rgb: [30, 80, 210] };
      const { operations } = await ask('make the pen red', [PEN]);
      expect(operations).toHaveLength(1);
    });

    it.each(['make the chair blue', 'brighten the chair'])('asks when the colours look like a person the check did not see: %s', async text => {
      const COAT: Box = { at: [20, 14, 40, 38], rgb: [190, 40, 40] }, FACE: Box = { at: [26, 5, 34, 14], rgb: [222, 178, 150] }, HAIR: Box = { at: [24, 2, 36, 14], rgb: [60, 38, 25] };
      const { view, operations, again } = await ask(text, [COAT, FACE, HAIR], [COAT, FACE, HAIR]);
      expect(operations).toEqual([]);
      expect(view.reply).toMatchObject({ kind: 'hint', reason: 'needs-area' });
      // The person's own click still decides.
      const picked = await again(COAT);
      expect(picked.operations).toHaveLength(1);
      expect(picked.adopted[0]!.some((coverage, i) => coverage > 0 && !inside(COAT, i))).toBe(false);
    });

    const whole = (...rgb: Box['rgb']): readonly Box[] => [{ ...LONE_CHAIR, rgb }];
    const PHOTOS: Readonly<Record<string, readonly Box[]>> = {
      'two-tone': [{ at: [18, 8, 42, 25], rgb: [25, 25, 25] }, { at: [18, 25, 42, 34], rgb: [190, 40, 40] }],
      'multi-colour': [{ at: [18, 8, 30, 34], rgb: [195, 40, 40] }, { at: [30, 8, 42, 34], rgb: [40, 165, 60] }],
      crimson: whole(200, 30, 40), grey: whole(120, 120, 120), 'light grey': whole(220, 220, 220), white: whole(246, 246, 246), black: whole(14, 14, 14), 'behind a mask': whole(190, 40, 40),
    };
    const FORMS = ['make the X blue', 'make the red X blue', 'make the green X blue', 'make the X red', 'make the X white', 'make the X black', 'recolor the X to navy', 'make the wooden X blue',
      'make the white X navy', 'make the black X white', 'brighten the X', 'darken my X a bit', 'dim the X', 'make the X brighter', 'make the X a bit darker', 'warm the X', 'warm up the X', 'make the X warmer'];
    /** Where main drafts nothing for its own "bottle" and the lane does what was asked. Any other difference is a defect. */
    const MAIN_REFUSES: Readonly<Record<string, RegExp>> = {
      'warming a marked object': /\bwarm(?:er)?\b/u, 'a marked white or black object to a colour': /^make the (?:white|black) X /u,
    };
    it.each(Object.keys(PHOTOS))('after the click a named object does all that main’s “bottle” does with the same mark, and never asks again: %s', async photo => {
      const outcome = async (form: string, noun: string, clickFirst: boolean) => {
        const text = form.replace('X', noun);
        const first = await ask(clickFirst ? null : text, PHOTOS[photo]!, [LONE_CHAIR]);
        if (photo === 'behind a mask') Object.assign(first.adapter, { maskHidesPhoto: true });
        const question = first.view.reply?.text === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pickNamedObject(noun);
        const { view, operations } = await first.again(LONE_CHAIR, text);
        return { question, does: operations.length > 0 || view.refusal === 'mask-hides-photo', drafts: operations.length, reply: view.reply?.text, seen: JSON.stringify({ refusal: view.refusal, reply: view.reply,
          operations: operations.map(({ instanceId: _id, ...operation }) => operation) }).replaceAll(new RegExp(`\\b${noun}\\b`, 'gu'), 'X') };
      };
      for (const form of FORMS) {
        const main = await outcome(form, 'bottle', true);
        const marked = await outcome(form, 'chair', true);
        const clicked = await outcome(form, 'chair', false);
        for (const lane of clicked.question ? [marked, clicked] : [marked]) {
          expect(lane.reply, form).not.toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pickNamedObject('chair'));
          if (main.drafts === 0 && lane.does && Object.values(MAIN_REFUSES).some(known => known.test(form))) continue;
          expect(lane.seen, form).toBe(main.seen);
        }
      }
    }, 60_000);

    it('names the main product again when an unmarked recolour reuses the region of a cleared mark', async () => {
      const { adopted, again, clearThen } = await ask('make the red chair blue', [LONE_CHAIR]);
      const marked = await again(Float32Array.from(adopted[0]!, coverage => coverage / 255), 'make the red chair navy');
      expect(marked.view.reply?.text).toBe('Made it navy.');
      const cleared = await clearThen('make the red sofa green');
      expect(cleared.adopted).toHaveLength(1);
      expect(cleared.view.reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.mainProductRecolored('green'));
    });

    it.each([
      ['darken the background', 'brighten the background', true, 350], ['make the bottle brighter', 'make the bottle darker', true, -350], ['make the bottle brighter', 'make the bottle brighter', true, 350],
      ['make the bottle brighter', 'make the bottle darker', false, -350],
    ] as const)('main’s words go on adjusting the draft on screen in its own area after its mark is removed: %s, then %s (product found: %s)', async (first, then, found, exposure) => {
      const s = await ask(null, [BOTTLE, CHAIR], found ? [BOTTLE] : []);
      const marked = await s.again(CHAIR, first);
      const cleared = await s.clearThen(then);
      expect(cleared.operations).toEqual([{ ...marked.operations[0]!, exposureMilliEv: exposure }]);
      expect(cleared.adopted).toHaveLength(1);
    });

    it.each([['subject'], ['bottle'], ['clock'], ['chair']])('after a mark made for "%s" is removed, an everyday name asks for the click and main’s words go on', async drafted => {
      for (const asked of ['it', 'subject', 'bottle', 'clock', 'armchair', 'chair']) for (const removed of [false, true]) {
        const label = `${drafted} then ${asked}, mark ${removed ? 'removed' : 'present'}`;
        const s = await ask(null, [BOTTLE, CHAIR]);
        const marked = await s.again(CHAIR, `make the ${drafted} brighter`);
        const words = asked === 'it' ? 'make it darker' : `make the ${asked} darker`;
        const { view, operations } = removed ? await s.clearThen(words) : await s.again(CHAIR, words);
        const everyday = ['clock', 'armchair', 'chair'].includes(asked);
        if (removed && everyday) {
          expect(view.reply?.text, label).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pickNamedObject(asked));
          expect(operations, label).toEqual(marked.operations);
        } else if (asked !== 'it') expect(operations, label).toEqual([{ ...marked.operations[0]!, exposureMilliEv: -350 }]);
        else expect(view.reply?.kind, label).toBe('draft');
      }
    }, 60_000);

    it.each(['make the red chair brighter', 'make the red chair blue'])('asks once more, then drafts on the whole clicked chair beside the draft on screen: %s', async first => {
      const seat: Box = { at: [42, 29, 52, 34], rgb: [190, 40, 40] }, chair: Box = { ...CHAIR, rgb: [25, 25, 25] };
      const s = await ask(null, [BOTTLE, seat, chair]);
      const marked = await s.again(chair, first);
      const asked = await s.clearThen('make the chair darker');
      expect(asked.view.reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pickNamedObject('chair'));
      expect(asked.operations).toEqual(marked.operations);
      const picked = await s.again(chair, 'make the chair darker');
      expect(picked.view.reply?.text).toBe('Made the subject darker, a little.');
      // An earlier look on the same area is set, not doubled; a recolour stays under the new look.
      expect(picked.operations).toHaveLength(first.endsWith('blue') ? 2 : 1);
      expect(picked.operations.find(operation => operation.kind === 'exposure')).toMatchObject({ exposureMilliEv: -350 });
      expect(picked.adopted.at(-1)!.every((coverage, i) => (coverage > 127) === inside(chair, i))).toBe(true);
    });

    it('gives an unmarked name an area of its own when nothing on the photo speaks against it', async () => {
      const HALF: Box = { ...LONE_CHAIR, at: [18, 8, 30, 34] };
      const s = await ask(null, [LONE_CHAIR]);
      await s.again(HALF, 'make the clock brighter');
      const other = await s.clearThen('make the chair darker');
      expect(other.operations.map(operation => operation.kind === 'exposure' && operation.exposureMilliEv)).toEqual([350, -350]);
      expect(other.adopted).toHaveLength(2);
      expect(other.view.reply!.text).toContain('the main product');
    });

    it.each(['make the chair blue', 'brighten the chair', 'brighten the bottle'])('refuses a photo whose mask hides part of it before it looks for a product: %s', async text => {
      const hidden = await ask(null, [LONE_CHAIR]);
      Object.assign(hidden.adapter, { maskHidesPhoto: true });
      const { view, operations, adopted } = await hidden.clearThen(text);
      expect(view.refusal).toBe('mask-hides-photo');
      expect([operations, adopted]).toEqual([[], []]);
    });

    it('still looks for a person when the mark covers the whole photo and so points at nothing', async () => {
      peopleCheck.run.mockResolvedValue('detected');
      const everything = await ask(null, [LONE_CHAIR]);
      const covered = await everything.again(new Float32Array(width * height).fill(1), 'make the chair blue');
      expect(covered.operations).toEqual([]);
      expect(covered.view.refusal).toBe('needs-target');
    });

    it.each(['make the chair red and blue', 'make the chair blue but not the handle', 'make the chair blue and warmer', 'darken it but not the chair'])('answers %s as it answers a name it does not know', async text => {
      const outcome = async (words: string) => {
        const { view, operations } = await ask(words, [LONE_CHAIR]);
        return JSON.stringify({ operations: operations.map(({ instanceId: _id, ...operation }) => operation), refusal: view.refusal, reply: view.reply,
          clauses: view.brief?.clauses.map(clause => [clause.wording, clause.support, clause.scope]) }).replaceAll(/\bspatula\b/gu, 'chair');
      };
      expect(await outcome(text)).toBe(await outcome(text.replace('chair', 'spatula')));
    });
  });

  it('asks for a marked area instead of recolouring the whole product when the words name one part', async () => {
    const width = 40, height = 30;
    const f = fixture(width, height);
    const tan = [204, 183, 140, 255];
    const inSubject = (i: number) => i % width >= 10 && i % width < 30 && i >= 5 * width && i < 25 * width;
    const alpha = Uint8Array.from({ length: width * height }, (_, i) => inSubject(i) ? 255 : 0);
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < alpha.length; i++) data.set(inSubject(i) ? tan : [250, 250, 250, 255], i * 4);
    f.environment.renderer = { captureCompositeSample: () => ({ width, height, data }),
      deepColorReadbackSupported: () => false } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    await f.session.admitSource(f.document);
    const before = useEditorStore.getState();
    expect(f.session.client.dispatch({ type: 'submit', text: 'Recolor the cap dark green', context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().brief?.clauses).toMatchObject([{ wording: 'Recolor the cap dark green', support: 'needs-target' }]));
    expect(f.session.client.getView().currentDraft).toBeNull();
    expect(f.adapter.adoptLocalSubjectBackground).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('holds an edit whose requested protection needs a target before presenting a draft', async () => {
    const { session, document, adapter } = fixture();
    await session.admitSource(document);
    const before = useEditorStore.getState();
    const text = 'Remove the logo, but keep the labels unchanged';
    session.client.dispatch({ type: 'submit', text, context: session.client.getView().inputContext });
    await waitForState(() => expect(session.client.getView()).toMatchObject({ refusal: 'needs-clarification', currentDraft: null }));
    expect(session.client.getView().brief?.clauses).toMatchObject([{ wording: 'keep the labels unchanged', support: 'needs-clarification' }]);
    expect(adapter.native.prepare).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('restores a checked local draft through the native host after the next render is refused', async () => {
    const f = fixture();
    const firstReview = await f.ready();
    const before = f.session.client.getView();
    vi.mocked(f.adapter.native.prepare).mockResolvedValueOnce({ code: 'refused', reason: 'proof-unavailable' });
    expect(f.session.client.dispatch({ type: 'submit', text: 'brighten it', context: before.inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().retainedDraftAfterRefusal).toBe(true));
    await waitForState(() => expect(f.session.client.getView().actions.keep.enabled).toBe(true));
    const restored = f.session.client.getView();
    expect(restored.publicationReview).toMatchObject({ branchId: firstReview.branchId, graphDigest: firstReview.graphDigest });
    expect(restored.reply).toEqual(before.reply);
    expect(f.adapter.native.show).toHaveBeenCalledOnce();
    expect(f.adapter.keep).not.toHaveBeenCalled();
  });

  it.each(['cutout', 'opaque'] as const)('offers precise crop alternatives only from reliable %s bounds', async kind => {
    const width = 48, height = 80;
    const f = fixture(width, height);
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = i % width, y = Math.floor(i / width);
      const product = x >= 7 && x < 41 && y >= 3 && y < 77;
      data.set([45, 80, 125, kind === 'opaque' || product ? 255 : 0], i * 4);
    }
    f.environment.renderer = {
      captureCompositeSample: () => ({ width, height, data }),
      deepColorReadbackSupported: () => false,
    } as unknown as Compositor;
    await f.session.admitSource(f.document);
    const send = async (words: string) => {
      expect(f.session.client.dispatch({ type: 'submit', text: words, context: f.session.client.getView().inputContext }).code).toBe('accepted');
      await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
      expect(f.environment.history.undoStack).toHaveLength(0);
      return f.session.client.getView().currentDraft!.graph;
    };
    const cropped = await send('crop to square');
    const originalCrop = findWholePhotoCropV1(cropped);
    expect(originalCrop).toMatchObject({ kind: 'crop', aspectWidth: 1, aspectHeight: 1, topPixels: 16 });
    if (kind === 'opaque') {
      expect(f.session.peekSquareCropChoice?.()).toBeNull();
      return;
    }
    expect(f.session.peekSquareCropChoice?.()).toBe('fit-whole-product');
    expect(f.session.repositionCrop?.({ x: 0, y: 7 })).toBe(true);
    await waitForState(() => expect(findWholePhotoCropV1(f.session.client.getView().currentDraft!.graph)?.topPixels).toBe(7));
    const chosenCrop = findWholePhotoCropV1(f.session.client.getView().currentDraft!.graph);
    const framed = await send('Fit Whole Product');
    expect(framed.operations).toEqual([expect.objectContaining({ kind: 'frame-subject', square: 1 })]);
    expect(f.session.peekSquareCropChoice?.()).toBe('crop-instead');
    const restored = await send('Crop Instead');
    expect(findWholePhotoCropV1(restored)).toEqual(chosenCrop);
    expect(f.session.peekSquareCropChoice?.()).toBe('fit-whole-product');
  });

  it('adopts the first typed mask and shows its draft together without a prior draft or History', async () => {
    const f = fixture(30, 20);
    const alpha = Uint8Array.from({ length: 600 }, (_, i) => i % 30 >= 10 && i % 30 < 20 && i >= 150 && i < 450 ? 255 : 0);
    // The subject is drawn into the sample so its outline has real edges for the cutout grade to find.
    const sample = Uint8Array.from({ length: 2400 }, (_, i) => (i % 4 === 3 ? 255 : alpha[i >> 2] ? 40 : 235));
    f.environment.renderer = { captureCompositeSample: () => ({ width: 30, height: 20, data: sample }),
      deepColorReadbackSupported: () => false } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
      const region = { regionId: 'typed-region', acceptanceId: 'typed-acceptance', source: attempt.source,
        referenceBranchId: 'typed-source', referenceFrameId: 'typed-source-frame', width: 30, height: 20,
        mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(30, 20, alpha8)!,
        provenance: 'local-match' as const, polarity: 'edit-inside' as const };
      capability = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    await f.session.admitSource(f.document);
    const before = useEditorStore.getState();
    expect(f.session.client.dispatch({ type: 'submit', text: 'darken the background without changing the product', context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().currentDraft).not.toBeNull());
    const graph = f.session.client.getView().currentDraft!.graph;
    expect(graph.regions).toHaveLength(1);
    expect(graph.operations).toEqual([expect.objectContaining({ kind: 'exposure', exposureMilliEv: -350, scope: { kind: 'region', regionId: 'typed-region' } })]);
    expect(f.adapter.adoptRegion).not.toHaveBeenCalled();
    expect(f.adapter.keep).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    expect(f.session.client.dispatch({ type: 'steer', text: 'more', context: f.session.client.getView().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().currentDraft?.graph.operations[0]).toMatchObject({ exposureMilliEv: -525 }));
    expect(subjectCutout.compute).toHaveBeenCalledOnce();
    expect(f.adapter.adoptLocalSubjectBackground).toHaveBeenCalledOnce();
  });

  it('shows a detached background mask with no selection, document or History change', async () => {
    const f = fixture(30, 20);
    const rgba = new Uint8Array(2400).fill(90);
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    const alpha = Uint8Array.from({ length: 600 }, (_, i) => i % 30 >= 10 && i % 30 < 20 && i >= 150 && i < 450 ? 255 : 0);
    const capture = vi.fn(() => ({ width: 30, height: 20, data: rgba }));
    f.environment.renderer = { captureCompositeSample: capture, deepColorReadbackSupported: () => false } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    await f.ready();
    const before = useEditorStore.getState();
    expect(await f.session.subjectBackground!.prepare()).toBe('ready');
    const result = await f.session.subjectBackground!.propose('background');
    expect(result.code).toBe('proposed');
    expect(f.ports.previewRegion).toHaveBeenLastCalledWith(expect.objectContaining({ width: 30, height: 20 }));
    expect(f.adapter.adoptRegion).not.toHaveBeenCalled(); expect(f.adapter.keep).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document); expect(useEditorStore.getState().history).toBe(before.history);
    expect(useEditorStore.getState().document!.selection).toBeNull();
    expect(subjectCutout.compute).toHaveBeenCalledOnce();
  });
  it('does not load inference for the model route or read pixels without source admission', async () => {
    const f = fixture();
    expect(await f.session.subjectBackground!.prepare()).toBe('idle');
    expect(subjectCutout.compute).not.toHaveBeenCalled();
    f.session.provider.setRoute('model');
    expect(await f.session.subjectBackground!.prepare()).toBe('unsupported');
    expect(await f.session.subjectBackground!.propose('subject')).toEqual({ code: 'refused', reason: 'unsupported', message: SUBJECT_BACKGROUND_REFUSAL_COPY.unsupported });
    expect(subjectCutout.compute).not.toHaveBeenCalled();
  });
  it('does not reuse native pixels after their resource witness becomes stale', async () => {
    const f = fixture(); await f.ready();
    vi.spyOn(f.adapter, 'sourceIsCurrent').mockReturnValue(false);
    expect(await f.session.subjectBackground!.prepare()).toBe('idle');
    expect(subjectCutout.compute).not.toHaveBeenCalled();
  });

  it('still drafts a visible blur step and notes when the background was already soft', async () => {
    const f = fixture(40, 30);
    const alpha = Uint8Array.from({ length: 1200 }, (_, i) => {
      const x = i % 40, y = Math.floor(i / 40);
      return x >= 12 && x < 28 && y >= 8 && y < 22 ? 255 : 0;
    });
    const studioRgba = new Uint8Array(4800);
    for (let i = 0; i < 1200; i++) {
      const c = alpha[i]! > 0 ? [140, 88, 54] : [255, 255, 255];
      studioRgba.set([c[0]!, c[1]!, c[2]!, 255], i * 4);
    }
    f.environment.renderer = {
      captureCompositeSample: () => ({ width: 40, height: 30, data: studioRgba }),
      deepColorReadbackSupported: () => false,
    } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
      const region = { regionId: 'typed-region', acceptanceId: 'typed-acceptance', source: attempt.source,
        referenceBranchId: 'typed-source', referenceFrameId: 'typed-source-frame', width: 40, height: 30,
        mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(40, 30, alpha8)!,
        provenance: 'local-match' as const, polarity: 'edit-inside' as const };
      capability = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    await f.session.admitSource(f.document);
    const before = useEditorStore.getState();

    expect(f.session.client.dispatch({
      type: 'submit',
      text: 'blur the background',
      context: f.session.client.getView().inputContext,
    }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().currentDraft).not.toBeNull());
    expect(f.session.client.getView().refusal).toBeNull();
    expect(f.session.client.getView().currentDraft!.graph.operations).toEqual([
      expect.objectContaining({ kind: 'gaussian-blur', scope: { kind: 'region', regionId: 'typed-region' } }),
    ]);
    expect(f.session.client.getView().reply).toMatchObject({
      kind: 'draft',
      text: expect.stringMatching(/^Blurred the background \([\d.]+ px\); it was already soft\.$/u),
    });
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);

    const texturedRgba = new Uint8Array(4800);
    for (let i = 0; i < 1200; i++) {
      const x = i % 40, y = Math.floor(i / 40);
      const checker = ((Math.floor(x / 3) + Math.floor(y / 3)) % 2) === 0 ? 45 : 215;
      const c = alpha[i]! > 0 ? [140, 88, 54] : [checker, 230 - checker * 0.5, 90];
      texturedRgba.set([c[0]!, Math.round(c[1]!), c[2]!, 255], i * 4);
    }
    const f2 = fixture(40, 30);
    f2.environment.renderer = {
      captureCompositeSample: () => ({ width: 40, height: 30, data: texturedRgba }),
      deepColorReadbackSupported: () => false,
    } as unknown as Compositor;
    let capability2: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(f2.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
      const region = { regionId: 'typed-region', acceptanceId: 'typed-acceptance', source: attempt.source,
        referenceBranchId: 'typed-source', referenceFrameId: 'typed-source-frame', width: 40, height: 30,
        mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(40, 30, alpha8)!,
        provenance: 'local-match' as const, polarity: 'edit-inside' as const };
      capability2 = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
      return { code: 'accepted', region, capability: capability2! };
    });
    f2.adapter.getSubjectBackgroundCapability = () => capability2;
    await f2.session.admitSource(f2.document);
    expect(f2.session.client.dispatch({
      type: 'submit',
      text: 'blur the background',
      context: f2.session.client.getView().inputContext,
    }).code).toBe('accepted');
    await waitForState(() => expect(f2.session.client.getView().currentDraft).not.toBeNull());
    expect(f2.session.client.getView().currentDraft!.graph.operations).toEqual([
      expect.objectContaining({ kind: 'gaussian-blur', scope: { kind: 'region', regionId: 'typed-region' } }),
    ]);
  });

  it('uses the feathered on-device face mask for "the face" and "just the face", and falls back to one drag over the face when absent', async () => {
    const { resetAskAreaState, setAskMarkedArea } = await import('@/ui/automation/agentRun/creative/partner/area/askAreaState');
    resetAskAreaState();
    try {
      const f = fixture(40, 30);
      const opaqueSample = new Uint8Array(4800).fill(200);
      for (let i = 3; i < opaqueSample.length; i += 4) opaqueSample[i] = 255;
      f.environment.renderer = {
        captureCompositeSample: () => ({ width: 40, height: 30, data: opaqueSample }),
        deepColorReadbackSupported: () => false,
      } as unknown as Compositor;
      const subjectAlpha = Uint8Array.from({ length: 1200 }, (_, i) => {
        const x = i % 40, y = Math.floor(i / 40);
        return x >= 8 && x < 32 && y >= 4 && y < 28 ? 255 : 0;
      });
      const faceGridData = new Float32Array(256 * 256);
      for (let y = 32; y < 88; y += 1) {
        for (let x = 96; x < 160; x += 1) {
          faceGridData[y * 256 + x] = y >= 40 && y < 80 && x >= 104 && x < 152 ? 1 : 0.45;
        }
      }
      const faceGrid = {
        grid: faceGridData,
        preprocess: {
          kind: 'rgba8-aspect-fit-letterbox-256-v1' as const,
          sourceWidth: 40,
          sourceHeight: 30,
          padLeft: 0,
          padTop: 32,
          resizedWidth: 256,
          resizedHeight: 192,
        },
      };
      let capability: SubjectBackgroundCapabilityV1 | undefined;
      let adoptedTarget: string | null = null;
      let adoptedAlpha: Uint8Array | null = null;
      vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, target, alpha8 }) => {
        adoptedTarget = target;
        adoptedAlpha = alpha8;
        const region = {
          regionId: `face-region-${attempt.intentRevision}`,
          acceptanceId: `face-acceptance-${attempt.intentRevision}`,
          source: attempt.source,
          referenceBranchId: 'typed-source',
          referenceFrameId: 'typed-source-frame',
          width: 40,
          height: 30,
          mapping: 'identity-v1' as const,
          maskGeneration: 0,
          maskDigest: reviewedSelectionAlpha8DigestV1(40, 30, alpha8)!,
          provenance: 'local-match' as const,
          polarity: 'edit-inside' as const,
        };
        capability = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
        return { code: 'accepted', region, capability: capability! };
      });
      f.adapter.getSubjectBackgroundCapability = () => capability;

      // 1. Portrait with on-device face: "brighten the face" and "brighten just the face" edit only the feathered face, not the torso.
      subjectCutout.compute.mockResolvedValue({ alpha: subjectAlpha, method: 'portrait', faceGrid });
      await f.session.admitSource(f.document);
      expect(f.session.client.dispatch({
        type: 'submit',
        text: 'brighten the face',
        context: f.session.client.getView().inputContext,
      }).code).toBe('accepted');
      await waitForState(() => expect(f.session.client.getView().currentDraft).not.toBeNull());
      expect(adoptedTarget).toBe('face');
      expect(adoptedAlpha![24 * 40 + 20]).toBe(0); // Torso inside subjectAlpha stays 0 in face mask
      expect(f.session.client.getView().reply?.text).toBe('Made the face brighter, a little.');

      expect(f.session.client.dispatch({
        type: 'steer',
        text: 'undo that',
        context: f.session.client.getView().inputContext!,
      }).code).toBe('accepted');
      await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));

      expect(f.session.client.dispatch({
        type: 'steer',
        text: 'brighten just the face',
        context: f.session.client.getView().inputContext!,
      }).code).toBe('accepted');
      await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
      expect(f.session.client.getView().reply?.text).toBe('Made the face brighter, a little.');

      // 2. Photo with no clear face on-device: asks for one drag over the face without setting a refusal banner, then reuses the dragged area.
      const fNoFace = fixture(40, 30);
      fNoFace.environment.renderer = {
        captureCompositeSample: () => ({ width: 40, height: 30, data: opaqueSample }),
        deepColorReadbackSupported: () => false,
      } as unknown as Compositor;
      let capNoFace: SubjectBackgroundCapabilityV1 | undefined;
      vi.mocked(fNoFace.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
        const region = {
          regionId: 'dragged-face-region',
          acceptanceId: 'dragged-face-acceptance',
          source: attempt.source,
          referenceBranchId: 'typed-source',
          referenceFrameId: 'typed-source-frame',
          width: 40,
          height: 30,
          mapping: 'identity-v1' as const,
          maskGeneration: 0,
          maskDigest: reviewedSelectionAlpha8DigestV1(40, 30, alpha8)!,
          provenance: 'local-match' as const,
          polarity: 'edit-inside' as const,
        };
        capNoFace = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
        return { code: 'accepted', region, capability: capNoFace! };
      });
      fNoFace.adapter.getSubjectBackgroundCapability = () => capNoFace;
      subjectCutout.compute.mockResolvedValue({ alpha: subjectAlpha, method: 'plain-background' });
      await fNoFace.session.admitSource(fNoFace.document);

      expect(fNoFace.session.client.dispatch({
        type: 'submit',
        text: 'brighten just the face',
        context: fNoFace.session.client.getView().inputContext,
      }).code).toBe('accepted');
      await waitForState(() => expect(fNoFace.session.client.getView().execution).toBe('idle'));
      expect(fNoFace.session.client.getView().currentDraft).toBeNull();
      expect(fNoFace.session.subjectBackground!.getFailure?.() ?? null).toBeNull();
      expect(fNoFace.session.client.getView().reply).toEqual({
        kind: 'hint',
        reason: 'needs-area',
        text: 'No clear face found. Drag over the face, then ask again.',
      });

      const dragged = new Float32Array(1200);
      for (let y = 5; y < 14; y += 1) for (let x = 15; x < 25; x += 1) dragged[y * 40 + x] = 0.85;
      setAskMarkedArea({ documentId: fNoFace.document.id, revision: fNoFace.document.revision, width: 40, height: 30 }, dragged);
      expect(fNoFace.session.client.dispatch({
        type: 'submit',
        text: 'brighten the face',
        context: fNoFace.session.client.getView().inputContext,
      }).code).toBe('accepted');
      await waitForState(() => expect(fNoFace.session.client.getView().currentDraft).not.toBeNull());
      expect(fNoFace.session.client.getView().reply?.text).toBe('Made the face brighter, a little.');
    } finally {
      resetAskAreaState();
    }
  });

  it('computes the cutout once per document version across blur, follow-ups, re-admission, and Undo', async () => {
    const f = fixture(40, 30);
    const alpha = Uint8Array.from({ length: 1200 }, (_, i) => {
      const x = i % 40, y = Math.floor(i / 40);
      return x >= 12 && x < 28 && y >= 8 && y < 22 ? 255 : 0;
    });
    const texturedRgba = new Uint8Array(4800);
    for (let i = 0; i < 1200; i++) {
      const x = i % 40, y = Math.floor(i / 40);
      const checker = ((Math.floor(x / 3) + Math.floor(y / 3)) % 2) === 0 ? 45 : 215;
      const c = alpha[i]! > 0 ? [140, 88, 54] : [checker, 230 - checker * 0.5, 90];
      texturedRgba.set([c[0]!, Math.round(c[1]!), c[2]!, 255], i * 4);
    }
    let sourceRevision = 1;
    f.environment.renderer = {
      captureCompositeSample: () => ({ width: 40, height: 30, data: texturedRgba }),
      deepColorReadbackSupported: () => false,
      getSourceRevision: () => sourceRevision,
      resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
    } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    let regionCounter = 0;
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
      const id = ++regionCounter;
      const region = {
        regionId: `typed-region-${id}`,
        acceptanceId: `typed-acceptance-${id}`,
        source: attempt.source,
        referenceBranchId: 'typed-source',
        referenceFrameId: 'typed-source-frame',
        width: 40,
        height: 30,
        mapping: 'identity-v1' as const,
        maskGeneration: 0,
        maskDigest: reviewedSelectionAlpha8DigestV1(40, 30, alpha8)!,
        provenance: 'local-match' as const,
        polarity: 'edit-inside' as const,
      };
      capability = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;

    await f.session.admitSource(f.document);
    expect(f.session.client.dispatch({
      type: 'submit',
      text: 'Blur the background',
      context: f.session.client.getView().inputContext,
    }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    expect(subjectCutout.compute).toHaveBeenCalledTimes(1);
    expect(subjectCutout.compute.mock.calls[0]?.[3]).toEqual({ retainRuntime: true, litBackdrop: true, onRefusalReason: expect.any(Function) });

    // Steering follow-ups reuse the bound background region without re-running cutout inference.
    expect(f.session.client.dispatch({
      type: 'steer',
      text: 'Darken the background',
      context: f.session.client.getView().inputContext!,
    }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    expect(subjectCutout.compute).toHaveBeenCalledTimes(1);

    // Editing to a second visual version computes once for v2.
    sourceRevision = 2;
    const v2Document = { ...f.document, revision: f.document.revision + 1 };
    f.environment.document = v2Document;
    useEditorStore.setState({ document: v2Document });
    vi.spyOn(f.adapter, 'getSource').mockReturnValue({
      ...creativeAssignmentSourceFixtureV1(),
      documentId: v2Document.id,
      revision: v2Document.revision,
      width: 40,
      height: 30,
    });
    await f.session.admitSource(v2Document);
    expect(f.session.client.dispatch({
      type: 'submit',
      text: 'Blur the background',
      context: f.session.client.getView().inputContext,
    }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    expect(subjectCutout.compute).toHaveBeenCalledTimes(2);

    // Undoing back to v1 restores v1's cached cutout without calling computeSubjectCutout a third time.
    sourceRevision = 1;
    const undoneV1 = { ...f.document, revision: f.document.revision + 2 };
    f.environment.document = undoneV1;
    useEditorStore.setState({ document: undoneV1 });
    vi.spyOn(f.adapter, 'getSource').mockReturnValue({
      ...creativeAssignmentSourceFixtureV1(),
      documentId: undoneV1.id,
      revision: undoneV1.revision,
      width: 40,
      height: 30,
    });
    await f.session.admitSource(undoneV1);
    expect(f.session.client.dispatch({
      type: 'submit',
      text: 'Blur the background',
      context: f.session.client.getView().inputContext,
    }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    expect(subjectCutout.compute).toHaveBeenCalledTimes(2);
  });
});

describe('private Creative Partner host boundaries (mock native adapter)', () => {
  // Empty / near-empty transparent single rasters (maxAlpha < 16) are still refused as translucent;
  // valid single-layer cutouts with opaque interior pixels are admitted directly by the adapter.
  it('names a refused empty transparent single raster as the reason, and nothing else', async () => {
    const f = fixture();
    const [layer] = f.document.layers;
    expect(f.document.layers).toHaveLength(1);
    const snapshot = (alpha0: number, alpha1: number) => ({ version: 1 as const, role: 'resource-color' as const, width: 2, height: 1, origin: 'webgl-lower-left' as const,
      storage: 'rgba8' as const, data: Uint8Array.from([9, 9, 9, alpha0, 9, 9, 9, alpha1]) });
    let alpha0 = 0;
    let alpha1 = 0;
    const capture = vi.fn(() => snapshot(alpha0, alpha1));
    f.environment.renderer = { deepColorReadbackSupported: () => false, captureCreativeNativeSnapshot: capture } as unknown as Compositor;
    mocked.create.mockResolvedValue(null);
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'refused', reason: 'unsupported', source: 'translucent' });
    expect(capture).toHaveBeenCalledWith(f.document, layer!.id);
    // A valid cutout with opaque interior is not misclassified as an empty translucent layer.
    alpha0 = 255;
    alpha1 = 0;
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'refused', reason: 'unsupported' });
    alpha1 = 255;
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'refused', reason: 'unsupported' });
    capture.mockReturnValueOnce(null as unknown as ReturnType<typeof snapshot>);
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'refused', reason: 'unsupported' });
    expect(f.session.client.getView().source).toBeNull();
  });

  it('says when nothing in a layered photo can be seen, and only then', async () => {
    const f = fixture();
    const cutout = { ...createRasterLayer({ id: 'cutout', name: 'Cutout', width: f.document.width, height: f.document.height }), blendMode: 'multiply' as const };
    const document = { ...f.document, layers: [{ ...f.document.layers[0]!, visible: false }, cutout] };
    f.environment.document = document; useEditorStore.setState({ document });
    let alpha = 15;
    f.environment.renderer = { captureCompositeSample: () => ({ width: 1, height: 1, data: Uint8Array.from([9, 9, 9, alpha]) }) } as unknown as Compositor;
    mocked.create.mockResolvedValue(null);
    expect(await f.session.admitSource(document)).toEqual({ code: 'refused', reason: 'unsupported', source: 'nothing-visible' });
    alpha = 16;
    expect(await f.session.admitSource(document)).toEqual({ code: 'refused', reason: 'unsupported' });
  });

  it('opens unbound without capture, admission, native work, or document mutation', () => {
    const f = fixture();
    const before = useEditorStore.getState().document;
    expect(mocked.create).not.toHaveBeenCalled();
    expect(f.session.client.getView().source).toBeNull();
    expect(f.session.client.dispatch({ type: 'submit', text: 'Warmer', context: null })).toEqual({ code: 'refused', reason: 'needs-source' });
    expect(f.adapter.native.prepare).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('installs checked context without executing and consumes it only on an explicit new intent', async () => {
    const f = fixture(), saved = await projectContextMaterialFixtureV1();
    await f.session.admitSource(f.document);
    expect(f.session.context.install(saved.manifest, Object.freeze({}) as ProjectContextTicketV1, [], null, saved.material)).toBe(true);
    expect(f.adapter.native.prepare).not.toHaveBeenCalled();
    expect(f.session.client.dispatch({ type: 'submit', text: 'Make it brighter', context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().currentDraft).not.toBeNull());
    const view = f.session.client.getView();
    expect(view.brief?.context?.manifestDigest).toBe(saved.manifest.manifestDigest);
    expect(view.currentDraft?.graph.operations.some(operation => operation.kind === 'temperature' && operation.temperaturePermille === 180)).toBe(true);
    expect(view.brief?.clauses.some(clause => clause.contextDependencies?.length)).toBe(true);
    f.session.context.invalidate();
    expect(f.session.client.getView().currentDraft).toBeNull();
    expect(f.session.client.getView().publicationReview).toBeNull();
  });

  it('mounts real History review and refreshes it after every manual source change', async () => {
    const f = fixture();
    await f.ready();
    f.session.demonstration.open();
    expect(f.session.demonstration.getView().open).toBe(true);
    const first = f.session.demonstration.getView().history?.listId;
    useEditorStore.setState({ history: createHistoryState() });
    const second = f.session.demonstration.getView().history?.listId;
    expect(second).toBeTruthy(); expect(second).not.toBe(first);
    useEditorStore.setState({ history: createHistoryState() });
    expect(f.session.demonstration.getView().history?.listId).not.toBe(second);
    expect(f.adapter.prepareManualDemonstration).not.toHaveBeenCalled();
    expect(f.adapter.acceptManualDemonstration).not.toHaveBeenCalled();
  });

  it('screens captured local taste probes and exposes only their paired thumbnails', async () => {
    const f = fixture(); await f.ready();
    let captures = 0;
    vi.mocked(f.adapter.captureComparison).mockImplementation(async nativeFrame => {
      expect(f.adapter.isFrameCurrent(nativeFrame)).toBe(true);
      const { width, height } = nativeFrame.attempt.source;
      const data = new Uint8Array(width * height * 4);
      const tone = ++captures % 2 ? 40 : 220;
      for (let pixel = 0; pixel < width * height; pixel++) data.set([tone, tone, tone, 255], pixel * 4);
      const png = encodeRgba8Png({ width, height, data });
      return { code: 'captured', frame: nativeFrame, pixels: { width, height, data },
        thumbnail: { imageUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...png)), width, height, coordinate: 'top-left' } };
    });
    const favorite = f.session.client.getView().currentDraft!.branchId;
    const context = f.session.client.getView().inputContext!;
    expect(f.session.client.dispatch({ type: 'start-taste', context }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().decision?.kind).toBe('taste'));
    const view = f.session.client.getView(), review = f.session.getTasteReview(view.decision!.decisionId);
    expect(review?.axis).toBe('temperature'); expect(review?.previews).toHaveLength(2);
    expect(review?.answeredQuestions).toBe(0); expect(captures).toBe(2);
    expect(f.adapter.captureProviderImage).not.toHaveBeenCalled();
    expect(f.session.client.getView().publicationReview).toBeNull();
    expect(f.session.getTasteReview('other-question')).toBeNull();
    const branchId = view.decision!.branchIds[1]!;
    expect(f.session.client.dispatch({ type: 'view-taste', decisionId: view.decision!.decisionId, branchId, context: view.inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().displayedFrame?.branchId).toBe(branchId));
    expect(f.session.getTasteReview(view.decision!.decisionId)?.answeredQuestions).toBe(0);
    expect(f.session.client.dispatch({ type: 'finish-taste', decisionId: view.decision!.decisionId, context: f.session.client.getView().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().displayedFrame?.branchId).toBe(favorite));
    expect(f.adapter.keep).not.toHaveBeenCalled();
    expect(captures).toBe(2);
  });

  it('prepares a real publication review for a partial draft whose supported clause is proven', async () => {
    const f = fixture();
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
    expect(f.session.client.dispatch({ type: 'submit', text: 'Make it warmer and give it a vintage film look',
      context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().decision?.kind).toBe('partial'));
    expect(f.session.client.getView().brief?.clauses.map(clause => clause.support)).toEqual(['executable', 'unsupported']);
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    const view = f.session.client.getView();
    expect(view.actions.keep.enabled).toBe(true);
    expect(view.decision?.kind).toBe('partial');
    expect(view.brief?.clauses.map(clause => clause.assessment)).toEqual(['mechanically-verified', 'unserved']);
    const clauseIds = view.decision?.clauseIds;
    expect(f.session.client.dispatch({ type: 'stop' })).toEqual({ code: 'accepted' });
    expect(f.session.client.getView()).toMatchObject({ execution: 'awaiting-choice', publication: 'none', publicationReview: null });
    expect(f.session.client.getView().decision?.kind).toBe('partial');
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    const refreshed = f.session.client.getView();
    expect(refreshed.decision).toMatchObject({ kind: 'partial', clauseIds });
    expect(refreshed.brief?.clauses.map(clause => clause.assessment)).toEqual(['mechanically-verified', 'unserved']);
    expect(f.adapter.keep).not.toHaveBeenCalled();
    // Keeping the supported subset is one native command; the unmet clause stays unserved.
    vi.mocked(f.adapter.keep).mockImplementation(async review => ({ code: 'committed', reviewId: review.reviewId,
      branchId: review.branchId, historyCommand: { label: 'Test Keep', do: () => {}, undo: () => {} },
      anchor: { publicationId: review.reviewId, commandId: 'command-1', ownedGraphDigest: review.graphDigest,
        currentSource: { ...review.source, revision: review.source.revision + 1, historyEpoch: review.source.historyEpoch + 1, sourceDigest: 'b'.repeat(64) } } }));
    expect((await f.session.keep(refreshed.publicationReview!)).code).toBe('committed');
    expect(f.adapter.keep).toHaveBeenCalledOnce();
    const kept = f.session.client.getView();
    expect(kept.publication).toBe('committed');
    expect(kept.announcement?.code).toBe('partial');
    expect(kept.brief?.clauses.map(clause => clause.assessment)).toEqual(['mechanically-verified', 'unserved']);
    expect(kept.brief?.clauses[1]?.support).toBe('unsupported');
  });

  it('keeps a preferred taste branch keepable as an ordinary complete draft', async () => {
    const f = fixture(); await f.ready();
    let captures = 0;
    vi.mocked(f.adapter.captureComparison).mockImplementation(async nativeFrame => {
      const { width, height } = nativeFrame.attempt.source;
      const data = new Uint8Array(width * height * 4);
      const tone = ++captures % 2 ? 40 : 220;
      for (let pixel = 0; pixel < width * height; pixel++) data.set([tone, tone, tone, 255], pixel * 4);
      const png = encodeRgba8Png({ width, height, data });
      return { code: 'captured', frame: nativeFrame, pixels: { width, height, data },
        thumbnail: { imageUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...png)), width, height, coordinate: 'top-left' } };
    });
    expect(f.session.client.dispatch({ type: 'start-taste', context: f.session.client.getView().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().decision?.kind).toBe('taste'));
    const question = f.session.client.getView();
    expect(question.publicationReview).toBeNull();
    expect(question.actions.keep.enabled).toBe(false);
    const preferred = question.decision!.branchIds[0]!;
    expect(f.session.client.dispatch({ type: 'answer-taste', decisionId: question.decision!.decisionId,
      answer: 'prefer-a', context: question.inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().decision?.kind).toBe('taste'));
    const second = f.session.client.getView();
    expect(f.session.client.dispatch({ type: 'finish-taste', decisionId: second.decision!.decisionId,
      context: second.inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    const settled = f.session.client.getView();
    expect(settled.currentDraft?.branchId).toBe(preferred);
    expect(settled.decision).toBeNull();
    expect(settled.brief?.clauses.map(clause => clause.assessment)).toEqual(['mechanically-verified']);
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    expect(f.session.client.getView().actions.keep.enabled).toBe(true);
    expect(f.adapter.keep).not.toHaveBeenCalled();
  });

  it('rejects accessor-bearing inputs before the private Stop wrapper reads them', () => {
    const f = fixture();
    const getter = vi.fn(() => 'stop');
    const input = { get type() { return getter(); } } as unknown as CreativeAssignmentInputV1;
    expect(f.session.client.dispatch(input).code).toBe('refused');
    expect(getter).not.toHaveBeenCalled();
  });

  it('maps only the current canonical review back to the private original native identities', async () => {
    const f = fixture();
    const review = await f.ready();
    expect(review).not.toBe(f.originalReview());
    expect((await f.session.keep(structuredClone(review))).code).toBe('refused');
    expect(f.adapter.keep).not.toHaveBeenCalled();
    await f.session.keep(review);
    expect(f.adapter.keep).toHaveBeenCalledWith(f.originalReview(), expect.any(AbortSignal));
    expect(f.adapter.preparePublicationReview).toHaveBeenCalledWith(
      vi.mocked(f.adapter.native.prepare).mock.calls[0]![0], review.branchId,
    );
  });

  it('retains the exact review during a detached pointer gesture that temporarily closes native admission', async () => {
    const f = fixture();
    const review = await f.ready();
    f.setAdmissionAvailable(false);
    useEditorStore.setState({ activeTool: 'lasso' });
    useEditorStore.setState({ viewport: { zoom: 2, panX: 10, panY: 20 } });
    expect(f.session.client.getView().sourceStatus).toBe('current');
    expect(f.session.client.getView().publicationReview).toBe(review);
    expect((await f.session.keep(review)).code).toBe('refused');
    expect(f.adapter.keep).not.toHaveBeenCalled();
    f.setAdmissionAvailable(true);
    await f.session.keep(review);
    expect(f.adapter.keep).toHaveBeenCalledOnce();
  });

  it('invalidates a manually changed photo without inventing a new source or admitting it automatically', async () => {
    const f = fixture();
    const review = await f.ready();
    const oldSource = f.session.client.getView().source;
    f.environment.document = { ...f.document, revision: f.document.revision + 1 };
    useEditorStore.setState({ document: f.environment.document });
    expect(f.session.client.getView().source).toEqual(oldSource);
    expect(f.session.client.getView().sourceStatus).toBe('changed');
    expect(f.session.client.getView().displayedFrame).toBeNull();
    expect((await f.session.keep(review)).code).toBe('refused');
    expect(mocked.create).toHaveBeenCalledTimes(1);
  });

  it('matches only on an explicit area request and retains the ring when native capture refuses', async () => {
    const f = fixture();
    const priorReview = await f.ready();
    const region = f.session.createRegionReview();
    expect(region).not.toBeNull();
    expect(f.adapter.captureComparison).not.toHaveBeenCalled();
    expect((await f.session.keep(priorReview)).code).toBe('refused');
    expect(region!.controller.stageRectangle({ x: 1, y: 1, w: 3, h: 2 })).toBe(true);
    expect(f.adapter.captureComparison).not.toHaveBeenCalled();
    await region!.controller.findLocalMatch();
    expect(f.adapter.captureComparison).toHaveBeenCalledOnce();
    expect(region!.controller.getView()).toMatchObject({ matchStatus: 'unavailable', canAccept: true });
    expect(f.adapter.keep).not.toHaveBeenCalled();
  });

  it('Stop aborts private pending Keep preparation without exposing a publication port to the runtime', async () => {
    const f = fixture();
    const review = await f.ready();
    let signal: AbortSignal | undefined;
    vi.mocked(f.adapter.keep).mockImplementation((input, pendingSignal) => new Promise(resolve => {
      signal = pendingSignal;
      pendingSignal?.addEventListener('abort', () => resolve({ code: 'refused', reviewId: input.reviewId, reason: 'cancelled' }), { once: true });
    }));
    const keeping = f.session.keep(review);
    expect(signal?.aborted).toBe(false);
    f.session.client.dispatch({ type: 'stop' });
    expect(signal?.aborted).toBe(true);
    expect(await keeping).toMatchObject({ code: 'refused', reason: 'cancelled' });
    expect(f.session.client).not.toHaveProperty('keep');
  });

  it('withdraws a prepared review on Stop and prepares a fresh one', async () => {
    const f = fixture();
    const previous = await f.ready();
    expect(f.session.client.dispatch({ type: 'stop' })).toEqual({ code: 'accepted' });
    expect(f.session.client.getView()).toMatchObject({ execution: 'idle', publication: 'none', publicationReview: null });
    await waitForState(() => expect(f.adapter.preparePublicationReview).toHaveBeenCalledTimes(2));
    const refreshed = f.session.client.getView().publicationReview;
    expect(refreshed).not.toBeNull();
    expect(refreshed).not.toBe(previous);
    expect((await f.session.keep(previous)).code).toBe('refused');
  });

  it('invalidates the old Keep for an area review and prepares exactly one fresh review after cancellation', async () => {
    const f = fixture();
    const previous = await f.ready();
    const region = f.session.createRegionReview();
    expect(region).not.toBeNull();
    expect(f.session.client.getView()).toMatchObject({ publication: 'none', publicationReview: null });
    expect((await f.session.keep(previous)).code).toBe('refused');
    f.session.cancelRegionReview(region!);
    await waitForState(() => expect(f.adapter.preparePublicationReview).toHaveBeenCalledTimes(2));
    const refreshed = f.session.client.getView().publicationReview;
    expect(refreshed).not.toBeNull();
    expect(refreshed).not.toBe(previous);
  });
});

describe('CP02 displayed progressive preview (R6)', () => {
  const progressiveFrame = (attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1, frameId: string): CreativeAssignmentFrameV1 =>
    ({ frameId, branchId: draft.branchId, graphDigest: draft.graphDigest, attempt, renderGeneration: 1, quality: 'progressive' });

  it('publishes one settled display per draft, grants no Keep, and flips off on the exact frame', async () => {
    const f = fixture();
    await f.session.admitSource(f.document);
    const seen: (ReturnType<typeof f.session.progressive.get>)[] = [];
    const stop = f.session.progressive.subscribe(() => seen.push(f.session.progressive.get()));
    let settle: (() => void) | undefined;
    const prepared = vi.mocked(f.adapter.native.prepare).getMockImplementation()!;
    vi.mocked(f.adapter.native.prepare).mockImplementationOnce(async (attempt, draft, signal) => {
      const deps = f.deps()!;
      // The real adapter fires once per preparation, after the displayed lease settles
      // and before proof. A second callback for the same settled state must not announce.
      deps.onDisplayedPreview!({ attempt, draft, frame: progressiveFrame(attempt, draft, 'visible-1'), isCurrent: () => true });
      deps.onDisplayedPreview!({ attempt, draft, frame: progressiveFrame(attempt, draft, 'visible-2'), isCurrent: () => true });
      await new Promise<void>(resolve => { settle = resolve; });
      return prepared(attempt, draft, signal);
    });
    expect(f.session.client.dispatch({ type: 'submit', text: 'Warmer overall', context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.progressive.get()).not.toBeNull());
    const shown = f.session.progressive.get()!;
    expect(seen).toEqual([shown]);
    const displaying = f.session.client.getView();
    expect(displaying.publicationReview).toBeNull();
    expect(displaying.actions.keep.enabled).toBe(false);
    expect(displaying.displayedFrame).toBeNull();
    expect(f.adapter.preparePublicationReview).not.toHaveBeenCalled();
    settle!();
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    expect(f.session.progressive.get()).toBeNull();
    expect(f.session.client.getView().displayedFrame?.quality).toBe('exact');
    expect(seen).toEqual([shown, null]);
    stop();
  });

  it('reports the displayed preview as a progressive draft and still prepares Keep on the exact settle', async () => {
    const f = fixture();
    await f.session.admitSource(f.document);
    let settle: (() => void) | undefined;
    const prepared = vi.mocked(f.adapter.native.prepare).getMockImplementation()!;
    vi.mocked(f.adapter.native.prepare).mockImplementationOnce(async (attempt, draft, signal) => {
      f.deps()!.onDisplayedPreview!({ attempt, draft, frame: progressiveFrame(attempt, draft, 'visible-1'), isCurrent: () => true });
      await new Promise<void>(resolve => { settle = resolve; });
      return prepared(attempt, draft, signal);
    });
    expect(f.session.client.dispatch({ type: 'submit', text: 'Warmer overall', context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.progressive.get()).not.toBeNull());
    // R71: the runtime view says what is on screen, so the label and the view cannot disagree.
    expect(f.session.client.getView().presentation).toBe('progressive-draft');
    expect(f.session.client.getView().actions.keep.enabled).toBe(false);
    expect(f.adapter.preparePublicationReview).not.toHaveBeenCalled();
    settle!();
    // `prepareReview` returns early on any presentation but `exact-draft`, so a preview that
    // outlived its settle would silently withhold Keep. It does not: the exact frame flips it.
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    expect(f.session.client.getView().presentation).toBe('exact-draft');
    expect(f.session.client.getView().actions.keep.enabled).toBe(true);
  });

  it('drops a displayed preview the adapter no longer reports as current', async () => {
    const f = fixture();
    await f.ready();
    const view = f.session.client.getView();
    const attempt = view.displayedFrame!.attempt, draft = view.currentDraft!;
    f.deps()!.onDisplayedPreview!({ attempt, draft, frame: progressiveFrame(attempt, draft, 'late-1'), isCurrent: () => false });
    expect(f.session.progressive.get()).toBeNull();
  });

  it('withdraws a live display when the source stops being current', async () => {
    const f = fixture();
    await f.ready();
    const view = f.session.client.getView();
    const attempt = view.displayedFrame!.attempt, draft = view.currentDraft!;
    f.deps()!.onDisplayedPreview!({ attempt, draft, frame: progressiveFrame(attempt, draft, 'live-1'), isCurrent: () => true });
    expect(f.session.progressive.get()).not.toBeNull();
    f.setAdmissionAvailable(false);
    expect(f.session.progressive.get()).toBeNull();
  });
});

it.each([true, false])('automatic preparation deferral is %s', async deferred => {
  vi.useFakeTimers();
  const f = fixture(9, 5, deferred);
  const capture = vi.fn(() => ({ width: 9, height: 5, data: new Uint8Array(180).fill(255) }));
  f.environment.renderer = { captureCompositeSample: capture } as unknown as Compositor;
  await vi.advanceTimersByTimeAsync(500);
  expect(capture.mock.calls.length > 0).toBe(!deferred);
  expect(mocked.create.mock.calls.length > 0).toBe(!deferred);
  if (deferred) {
    f.session.prepareSource?.();
    await vi.advanceTimersByTimeAsync(500);
    expect(capture).toHaveBeenCalledOnce();
    expect(mocked.create).toHaveBeenCalledOnce();
  }
  vi.useRealTimers();
});

it('pauses new source preparation while preserving the session', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.session.pausePreparation?.();
  const capture = vi.fn(() => ({ width: 9, height: 5, data: new Uint8Array(180).fill(255) }));
  f.environment.renderer = { captureCompositeSample: capture } as unknown as Compositor;
  useEditorStore.setState({ document: { ...f.document, revision: f.document.revision + 1 } });
  await vi.advanceTimersByTimeAsync(500);
  expect(capture).not.toHaveBeenCalled();
  expect(mocked.create).not.toHaveBeenCalled();
  f.session.prepareSource?.();
  await vi.advanceTimersByTimeAsync(500);
  expect(capture).toHaveBeenCalledOnce();
  expect(mocked.create).toHaveBeenCalledOnce();
  vi.useRealTimers();
});

it('waits for environment and raster WebGL texture upload before rendering starter thumbnails', async () => {
  const f = fixture(9, 5, true);
  let textureReady = false;
  const createSampler = vi.fn(() => null);
  f.environment.renderer = {
    createDraftThumbnailSampler: createSampler,
    getSourceRevision: () => 1,
    resources: { getTexture: () => (textureReady ? {} : null), getMaskGeneration: () => 0 },
  } as unknown as Compositor;
  f.setAdmissionAvailable(false);
  setTimeout(() => { f.setAdmissionAvailable(true); }, 8);
  setTimeout(() => { textureReady = true; }, 24);
  await f.session.renderStarterThumbnails!({
    starters: [{ text: 'Make it warmer' }],
    dpr: 1,
    signal: new AbortController().signal,
    onLook: vi.fn(),
  });
  expect(createSampler).toHaveBeenCalledOnce();
});

it('computes a 24 MP subject cutout once during idle starter thumbnails and reuses it on click without recomputing', async () => {
  const f = fixture(6000, 4000);
  const s1Source = { ...f.adapter.getSource(), sourceTier: 'S1' as const };
  f.adapter.getSource = () => s1Source;

  const previewW = 60;
  const previewH = 40;
  const previewRgba = new Uint8Array(previewW * previewH * 4);
  const previewAlpha = new Uint8Array(previewW * previewH);
  for (let y = 0; y < previewH; y += 1) {
    for (let x = 0; x < previewW; x += 1) {
      const i = y * previewW + x;
      const isSubject = x >= 20 && x < 40 && y >= 10 && y < 30;
      previewAlpha[i] = isSubject ? 255 : 0;
      const bgVal = (x + y) % 2 === 0 ? 180 : 80;
      previewRgba.set(isSubject ? [210, 150, 120, 255] : [bgVal, bgVal, bgVal, 255], i * 4);
    }
  }

  let activeMask: Float32Array | null = null;
  const captureCompositeSample = vi.fn((_document: unknown, _longEdge: number) => ({ width: previewW, height: previewH, data: previewRgba }));
  f.environment.renderer = {
    captureCompositeSample,
    deepColorReadbackSupported: () => false,
    getSourceRevision: () => 1,
    resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
    createDraftThumbnailSampler: () => ({
      scale: 30 / 6000,
      width: 30,
      height: 20,
      sample: (variant: Document) => {
        const out = new Uint8Array(30 * 20 * 4);
        for (let y = 0; y < 20; y += 1) {
          for (let x = 0; x < 30; x += 1) {
            const idx = (y * 30 + x) * 4;
            const checker = (x + y) % 2 === 0 ? 180 : 80;
            const cov = variant.layers.length > 1 && activeMask ? activeMask[y * 30 + x]! : 0;
            const effectType = variant.layers[1]?.effects[0]?.type;
            const bgTarget = effectType === 'gaussian-blur' ? 130 : Math.max(0, checker - 50);
            const level = variant.layers.length > 1
              ? Math.round(checker * (1 - cov) + bgTarget * cov)
              : variant.layers[0]!.effects.length > 0 ? Math.min(255, checker + 20) : checker;
            out.set([level, level, level, 255], idx);
          }
        }
        return { width: 30, height: 20, data: out };
      },
      setMask: (_layerId: string, mask: Float32Array | null) => { activeMask = mask; },
      dispose: () => { activeMask = null; },
    }),
  } as unknown as Compositor;

  subjectCutout.compute.mockResolvedValue({ alpha: previewAlpha, method: 'portrait' });
  let capability: SubjectBackgroundCapabilityV1 | undefined;
  vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
    const region = {
      regionId: 'typed-24mp-bg',
      acceptanceId: 'typed-24mp-acceptance',
      source: attempt.source,
      referenceBranchId: 'typed-24mp-branch',
      referenceFrameId: 'typed-24mp-frame',
      width: 6000,
      height: 4000,
      mapping: 'identity-v1' as const,
      maskGeneration: 0,
      maskDigest: reviewedSelectionAlpha8DigestV1(6000, 4000, alpha8)!,
      provenance: 'local-match' as const,
      polarity: 'edit-inside' as const,
    };
    capability = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
    return { code: 'accepted', region, capability: capability! };
  });
  f.adapter.getSubjectBackgroundCapability = () => capability;

  const origCreateElement = globalThis.document?.createElement?.bind(globalThis.document);
  const rankedSnapshots: (readonly string[])[] = [];
  const looks = new Map<string, string | null>();
  // Provide minimal 2D canvas encoding when running in Node Vitest without jsdom canvas pixels.
  if (!origCreateElement) {
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ putImageData: () => undefined }),
        toDataURL: () => 'data:image/jpeg;base64,thumb',
      }),
    });
    vi.stubGlobal('ImageData', class {
      constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    });
  }

  try {
    await f.session.renderStarterThumbnails!({
      starters: [{ text: 'Make it warmer', group: 'fixes' }],
      subjectStarters: [
        { text: 'Blur the background', group: 'background' },
        { text: 'Darken the background', group: 'background' },
      ],
      dpr: 1,
      signal: new AbortController().signal,
      onPlain: () => undefined,
      onRanked: texts => rankedSnapshots.push(texts),
      onLook: (text, url) => { looks.set(text, url); },
    });

    expect(subjectCutout.compute).toHaveBeenCalledTimes(1);
    // Background looks sit in their own fixed group, so ranking never reorders the recommended row for them.
    expect(rankedSnapshots.at(-1)).not.toContain('Darken the background');
    expect(looks.get('Darken the background')).toBeTruthy();
    expect(f.session.subjectBackground!.getFailure?.() ?? null).toBeNull();

    // Clicking the background tile admits the source and drafts immediately without recomputing the cutout.
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
    expect(
      f.session.client.dispatch({
        type: 'submit',
        text: 'Darken the background',
        context: f.session.client.getView().inputContext,
      }).code,
    ).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().currentDraft).not.toBeNull());
    expect(subjectCutout.compute).toHaveBeenCalledTimes(1);
    expect(captureCompositeSample.mock.calls.filter(([, longEdge]) => longEdge === 1500)).toHaveLength(1);
  } finally {
    if (!origCreateElement) {
      vi.unstubAllGlobals();
    }
  }
});

it('omits background tiles silently with no failure when idle cutout finds no clear subject', async () => {
  const f = fixture(4000, 3000);
  const s1Source = { ...f.adapter.getSource(), sourceTier: 'S1' as const };
  f.adapter.getSource = () => s1Source;
  const flatRgba = new Uint8Array(40 * 30 * 4).fill(140);
  for (let i = 3; i < flatRgba.length; i += 4) flatRgba[i] = 255;

  f.environment.renderer = {
    captureCompositeSample: () => ({ width: 40, height: 30, data: flatRgba }),
    deepColorReadbackSupported: () => false,
    getSourceRevision: () => 1,
    resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
    createDraftThumbnailSampler: () => ({
      scale: 40 / 4000,
      width: 40,
      height: 30,
      sample: (variant: Document) => {
        const level = variant.layers[0]!.effects.length > 0 ? 170 : 140;
        const out = new Uint8Array(40 * 30 * 4).fill(level);
        for (let i = 3; i < out.length; i += 4) out[i] = 255;
        return { width: 40, height: 30, data: out };
      },
      setMask: () => undefined,
      dispose: () => undefined,
    }),
  } as unknown as Compositor;
  subjectCutout.compute.mockResolvedValue({ alpha: new Uint8Array(40 * 30).fill(0), method: 'portrait' });

  const origDoc = globalThis.document;
  if (!origDoc) {
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ putImageData: () => undefined }),
        toDataURL: () => 'data:image/jpeg;base64,thumb',
      }),
    });
    vi.stubGlobal('ImageData', class {
      constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    });
  }
  try {
    const rankedSnapshots: (readonly string[])[] = [];
    const looks = new Map<string, string | null>();
    const beforeStore = useEditorStore.getState();
    await f.session.renderStarterThumbnails!({
      starters: [{ text: 'Make it warmer', group: 'fixes' }],
      subjectStarters: [{ text: 'Blur the background', group: 'background' }],
      dpr: 1,
      signal: new AbortController().signal,
      onRanked: texts => rankedSnapshots.push(texts),
      onLook: (text, url) => { looks.set(text, url); },
    });
    expect(subjectCutout.compute).toHaveBeenCalledTimes(1);
    expect(rankedSnapshots).toEqual([['Make it warmer']]);
    expect(looks.get('Blur the background')).toBeNull();
    expect(f.session.subjectBackground!.getFailure?.() ?? null).toBeNull();
    expect(useEditorStore.getState().document).toBe(beforeStore.document);
    expect(useEditorStore.getState().history).toBe(beforeStore.history);
  } finally {
    if (!origDoc) {
      vi.unstubAllGlobals();
    }
  }
});

it('keeps light studio backgrounds outside every local look, steers once, and explicitly grades the whole frame on request', async () => {
  const f = fixture(60, 40);
  const data = new Uint8Array(60 * 40 * 4).fill(255);
  for (let y = 10; y < 30; y++) for (let x = 20; x < 40; x++) data.set([90, 130, 60, 255], (y * 60 + x) * 4);
  f.environment.renderer = { captureCompositeSample: () => ({ width: 60, height: 40, data }), deepColorReadbackSupported: () => false } as unknown as Compositor;
  let capability: SubjectBackgroundCapabilityV1 | undefined;
  vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8, forKeep }) => {
    expect(alpha8[0]).toBe(0); expect(alpha8[20 * 60 + 30]).toBe(255);
    expect(forKeep).toBeUndefined();
    const region = { regionId: 'light-subject', acceptanceId: 'light-acceptance', source: attempt.source,
      referenceBranchId: 'light-source', referenceFrameId: 'light-frame', width: 60, height: 40,
      mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(60, 40, alpha8)!,
      provenance: 'local-match' as const, polarity: 'edit-inside' as const };
    capability = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
    return { code: 'accepted', region, capability: capability! };
  });
  f.adapter.getSubjectBackgroundCapability = () => capability;
  await f.session.admitSource(f.document);
  const before = useEditorStore.getState();
  f.session.client.dispatch({ type: 'submit', text: 'warmer', context: f.session.client.getView().inputContext });
  await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
  const original = f.session.client.getView().currentDraft!.graph;
  expect(original.operations.every(op => op.scope.kind === 'region')).toBe(true);
  expect(original.operations.map(op => op.kind)).toContain('temperature');
  expect(f.session.protection.getView().unavailable).toBe('no-area');
  expect(f.adapter.adoptLocalSubjectBackground).toHaveBeenCalledOnce();
  // On a light backdrop the product cutout is worked out once, and the look waits for it.
  expect(subjectCutout.compute).toHaveBeenCalledTimes(1);
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
  f.session.client.dispatch({ type: 'steer', text: 'a bit more', context: f.session.client.getView().inputContext! });
  await waitForState(() => expect(f.session.client.getView().currentDraft!.graph.operations).not.toEqual(original.operations));
  await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
  const steered = f.session.client.getView().currentDraft!.graph;
  f.session.client.dispatch({ type: 'steer', text: 'including the background', context: f.session.client.getView().inputContext! });
  await waitForState(() => expect(f.session.client.getView().currentDraft!.graph.regions).toHaveLength(0));
  const whole = f.session.client.getView().currentDraft!.graph;
  expect(whole.operations).toEqual(steered.operations.map(op => ({ ...op, scope: { kind: 'whole-photo' } })));
  expect(f.adapter.adoptLocalSubjectBackground).toHaveBeenCalledOnce();
  expect(f.adapter.keep).not.toHaveBeenCalled();
  expect(useEditorStore.getState().history).toBe(before.history);
});

it('keeps a white catalogue backdrop out of a warm look when the product legs and a caption badge run into the border', async () => {
  const size = 64, f = fixture(size, size);
  const data = new Uint8Array(size * size * 4).fill(255);
  const paint = (x0: number, y0: number, x1: number, y1: number, rgb: readonly number[]) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([...rgb, 255], (y * size + x) * 4);
  };
  paint(20, 2, 45, 54, [12, 97, 135]);
  for (const x of [21, 30, 38, 43]) paint(x, 54, x + 2, size, [10, 60, 90]);
  paint(48, 56, 63, 61, [20, 40, 110]);
  for (let x = 48; x < 63; x += 2) paint(x, 62, x + 1, 63, [60, 60, 60]);
  f.environment.renderer = { captureCompositeSample: () => ({ width: size, height: size, data }), deepColorReadbackSupported: () => false } as unknown as Compositor;
  let capability: SubjectBackgroundCapabilityV1 | undefined;
  vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
    expect(alpha8[0]).toBe(0); expect(alpha8[30 * size + 32]).toBe(255); expect(alpha8[(size - 1) * size + 22]).toBe(255);
    const region = { regionId: 'catalogue-subject', acceptanceId: 'catalogue-acceptance', source: attempt.source,
      referenceBranchId: 'catalogue-source', referenceFrameId: 'catalogue-frame', width: size, height: size,
      mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(size, size, alpha8)!,
      provenance: 'local-match' as const, polarity: 'edit-inside' as const };
    capability = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
    return { code: 'accepted', region, capability: capability! };
  });
  f.adapter.getSubjectBackgroundCapability = () => capability;
  await f.session.admitSource(f.document);
  f.session.client.dispatch({ type: 'submit', text: 'make it warmer', context: f.session.client.getView().inputContext });
  await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
  const graph = f.session.client.getView().currentDraft!.graph;
  expect(graph.operations.map(op => op.kind)).toContain('temperature');
  expect(graph.operations.every(op => op.scope.kind === 'region' && op.scope.regionId === 'catalogue-subject')).toBe(true);
  expect(f.adapter.adoptLocalSubjectBackground).toHaveBeenCalledOnce();
});

it('leaves an entirely white photo alone when there is no subject for a look to grade', async () => {
  const f = fixture(30, 20);
  f.environment.renderer = { captureCompositeSample: () => ({ width: 30, height: 20, data: new Uint8Array(2400).fill(255) }) } as unknown as Compositor;
  await f.session.admitSource(f.document);
  f.session.client.dispatch({ type: 'submit', text: 'warmer', context: f.session.client.getView().inputContext });
  await waitForState(() => expect(f.session.client.getView().brief?.clauses.every(clause => clause.support === 'already-satisfied')).toBe(true));
  expect(f.session.client.getView().currentDraft).toBeNull();
  expect(f.adapter.adoptLocalSubjectBackground).not.toHaveBeenCalled();
  expect(f.adapter.keep).not.toHaveBeenCalled();
});

describe('a look on a light backdrop and the product cutout', () => {
  /** A green product with a pale part on its right, on white, admitted; its cutout ends only when the test says so. */
  async function waiting() {
    const f = fixture(60, 40);
    const data = new Uint8Array(60 * 40 * 4).fill(255);
    for (let y = 10; y < 30; y++) for (let x = 20; x < 46; x++) data.set(x < 40 ? [90, 130, 60, 255] : [240, 240, 240, 255], (y * 60 + x) * 4);
    f.environment.renderer = { captureCompositeSample: () => ({ width: 60, height: 40, data }), deepColorReadbackSupported: () => false } as unknown as Compositor;
    let finish = (_result: { alpha: Uint8Array; method: string } | null) => {};
    subjectCutout.compute.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await f.session.admitSource(f.document);
    const said: boolean[] = [];
    f.session.subjectBackground!.findingProduct!.subscribe(() => said.push(f.session.subjectBackground!.findingProduct!.get()));
    const send = () => f.session.client.dispatch({ type: 'submit', text: 'warmer', context: f.session.client.getView().inputContext });
    return { f, said, send, finish: (result: { alpha: Uint8Array; method: string } | null) => { finish(result); } };
  }
  /** Only the cutout holds the pale part: the flood by tone leaves it out. */
  const palePart = 20 * 60 + 43;
  const productCutout = () => ({ alpha: Uint8Array.from({ length: 60 * 40 }, (_, i) => i % 60 >= 20 && i % 60 < 46 && i >= 600 && i < 1800 ? 255 : 0), method: 'portrait' });
  const adopted = (f: ReturnType<typeof fixture>) => vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls;
  afterEach(() => { vi.useRealTimers(); subjectCutout.compute.mockReset(); });

  it('waits for a cutout still being worked out, and says so after a second', async () => {
    const { f, said, send, finish } = await waiting();
    vi.useFakeTimers();
    send();
    await vi.advanceTimersByTimeAsync(900);
    expect(subjectCutout.compute).toHaveBeenCalledTimes(1);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(600);
    expect(said).toEqual([true]);
    expect(adopted(f)).toHaveLength(0);
    finish(productCutout());
    await vi.advanceTimersByTimeAsync(500);
    expect(said).toEqual([true, false]);
    expect(adopted(f)).toHaveLength(1);
    expect(adopted(f)[0]![0].alpha8[palePart]).toBe(255);
  });

  it('goes on without the cutout at the limit, and never takes it in later for that photo', async () => {
    const { f, said, send, finish } = await waiting();
    vi.useFakeTimers();
    send();
    await vi.advanceTimersByTimeAsync(4800);
    expect(adopted(f)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(700);
    expect(said).toEqual([true, false]);
    expect(adopted(f)).toHaveLength(1);
    const early = adopted(f)[0]![0].alpha8.slice();
    expect(early[palePart]).toBe(0);
    finish(productCutout());
    await vi.advanceTimersByTimeAsync(500);
    send();
    await vi.advanceTimersByTimeAsync(500);
    expect(adopted(f).length).toBeGreaterThan(1);
    expect(adopted(f).at(-1)![0].alpha8).toEqual(early);
  });

  it('lets Stop end the wait at once', async () => {
    const { f, said, send } = await waiting();
    vi.useFakeTimers();
    send();
    await vi.advanceTimersByTimeAsync(1500);
    expect(said).toEqual([true]);
    f.session.client.dispatch({ type: 'stop' });
    await vi.advanceTimersByTimeAsync(100);
    expect(said).toEqual([true, false]);
    expect(adopted(f)).toHaveLength(0);
  });
});

describe('Ask follow-ups on an automatically protected light background', () => {
  /** A 60 × 40 white product shot with a green subject at x 20..39, y 10..29, drafted as a protected colour correction. */
  async function protectedDraft(look = 'warmer') {
    const f = fixture(60, 40);
    const data = new Uint8Array(60 * 40 * 4).fill(255);
    for (let y = 10; y < 30; y++) for (let x = 20; x < 40; x++) data.set([90, 130, 60, 255], (y * 60 + x) * 4);
    f.environment.renderer = { captureCompositeSample: () => ({ width: 60, height: 40, data }), deepColorReadbackSupported: () => false } as unknown as Compositor;
    const adopted: { target: string; alpha8: Uint8Array; forKeep?: (signal: AbortSignal) => Promise<Uint8Array | null>; region: CreativeAssignmentRegionV1 }[] = [];
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, target, alpha8, forKeep }) => {
      const n = adopted.length;
      const region = { regionId: `area-${n}`, acceptanceId: `area-acceptance-${n}`, source: attempt.source,
        referenceBranchId: 'area-source', referenceFrameId: 'area-frame', width: 60, height: 40,
        mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(60, 40, alpha8)!,
        provenance: 'local-match' as const, polarity: 'edit-inside' as const };
      adopted.push({ target, alpha8: alpha8.slice(), forKeep, region });
      capability = issueSubjectBackgroundCapabilityV1(attempt, adopted.map(item => item.region)) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    await f.session.admitSource(f.document);
    f.session.client.dispatch({ type: 'submit', text: look, context: f.session.client.getView().inputContext });
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    const graph = () => f.session.client.getView().currentDraft!.graph;
    const original = graph();
    expect(original.regions.map(region => region.regionId)).toEqual(['area-0']);
    const follow = async (text: string) => {
      const before = graph();
      f.session.client.dispatch({ type: 'steer', text, context: f.session.client.getView().inputContext! });
      await waitForState(() => expect(graph()).not.toBe(before));
      await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
      return graph();
    };
    return { f, adopted, original, follow };
  }
  const inRegion = (graph: CreativeAssignmentGraphV1, regionId: string) =>
    graph.operations.length > 0 && graph.operations.every(op => op.scope.kind === 'region' && op.scope.regionId === regionId);

  it('keeps a standing white-background rule through an explicit mood and a whole-frame request', async () => {
    const previous = useLibraryStore.getState();
    useLibraryStore.setState({ hubProjectId: 'white-brief', projects: [{ id: 'white-brief', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [],
      brief: { objective: '', keep: ['Keep backgrounds pure white'], avoid: [], successChecks: [], updatedAt: 1 } }] });
    try {
      const { f, original } = await protectedDraft('cinematic');
      expect(inRegion(original, 'area-0')).toBe(true);
      expect(f.session.client.dispatch({ type: 'steer', text: 'the whole photo instead', context: f.session.client.getView().inputContext! }).code).toBe('accepted');
      await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
      expect(inRegion(f.session.client.getView().currentDraft!.graph, 'area-0')).toBe(true);
      expect(f.adapter.keep).not.toHaveBeenCalled();
    } finally { useLibraryStore.setState({ hubProjectId: previous.hubProjectId, projects: previous.projects }); }
  });

  it.each(['convert to black and white', 'warmer', 'matte fade'])('keeps "%s" off the light background, through a strength follow-up too', async look => {
    const { f, adopted, original } = await protectedDraft(look);
    expect(inRegion(original, 'area-0')).toBe(true);
    expect(adopted).toHaveLength(1);
    expect(adopted[0]!.alpha8[0]).toBe(0);
    expect(adopted[0]!.alpha8[20 * 60 + 30]).toBe(255);
    // On a light backdrop the product cutout is worked out once, and the look waits for it.
    expect(subjectCutout.compute).toHaveBeenCalledTimes(1);
    expect(f.adapter.keep).not.toHaveBeenCalled();
  });

  it.each(['whiten it', 'tidy the background', 'the background is messy'])('takes "%s" to the backdrop, with no click and the product left as it is', async words => {
    subjectCutout.compute.mockResolvedValue({ alpha: Uint8Array.from({ length: 60 * 40 }, (_, i) => i % 60 >= 20 && i % 60 < 40 && i >= 600 && i < 1800 ? 255 : 0), method: 'portrait' });
    const { adopted, original } = await protectedDraft(words);
    expect(inRegion(original, 'area-0')).toBe(true);
    expect(adopted.map(item => item.target)).toEqual(['background']);
    expect([adopted[0]!.alpha8[0], adopted[0]!.alpha8[20 * 60 + 30]]).toEqual([255, 0]);
  });

  it('steers the protected draft by strength and leaves the background protected', async () => {
    const { f, adopted, original, follow } = await protectedDraft();
    const less = await follow('a bit less');
    expect(inRegion(less, 'area-0')).toBe(true);
    expect(less.regions.map(region => region.regionId)).toEqual(['area-0']);
    expect(less.operations.map(op => op.kind)).toEqual(original.operations.map(op => op.kind));
    expect(less.operations).not.toEqual(original.operations);
    const more = await follow('much more');
    expect(inRegion(more, 'area-0')).toBe(true);
    expect(more.operations).not.toEqual(less.operations);
    expect(adopted).toHaveLength(1);
    // On a light backdrop the product cutout is worked out once, and the look waits for it.
    expect(subjectCutout.compute).toHaveBeenCalledTimes(1);
    expect(f.adapter.keep).not.toHaveBeenCalled();
  });

  it('lets an explicit area choice replace the automatic protection for the conversation', async () => {
    const whole = await protectedDraft();
    const everywhere = await whole.follow('the whole photo instead');
    expect(everywhere.regions).toHaveLength(0);
    expect(everywhere.operations.map(op => ({ ...op, scope: null }))).toEqual(whole.original.operations.map(op => ({ ...op, scope: null })));
    expect(everywhere.operations.every(op => op.scope.kind === 'whole-photo')).toBe(true);
    // The choice holds: a later request in the same conversation is not quietly protected again.
    const warmer = await whole.follow('warmer');
    expect(warmer.regions).toHaveLength(0);
    expect(warmer.operations.every(op => op.scope.kind === 'whole-photo')).toBe(true);
    expect(whole.adopted).toHaveLength(1);

    // The photo's cutout is worked out when the first look waits for it, so it is ready before that look.
    const alpha = new Uint8Array(60 * 40);
    for (let y = 10; y < 30; y++) for (let x = 20; x < 40; x++) alpha[y * 60 + x] = 255;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    const background = await protectedDraft();
    const behind = await background.follow('only the background');
    expect(background.adopted.map(item => item.target)).toEqual(['subject', 'background']);
    // The background the person named is the cutout's, unnarrowed by the protection it replaces.
    expect(background.adopted[1]!.alpha8[0]).toBe(255);
    expect(background.adopted[1]!.alpha8[20 * 60 + 30]).toBe(0);
    expect(inRegion(behind, 'area-1')).toBe(true);
    expect(behind.regions.map(region => region.regionId)).toEqual(['area-1']);
    const stronger = await background.follow('a bit more');
    expect(inRegion(stronger, 'area-1')).toBe(true);
    expect(stronger.regions.map(region => region.regionId)).toEqual(['area-1']);
  });

  it('intersects a relocation mask with the protection mask, in the draft and at Keep size', async () => {
    const { adopted, follow } = await protectedDraft();
    const left = await follow('only the left side');
    expect(adopted.map(item => item.target)).toEqual(['subject', 'left']);
    const { alpha8, forKeep } = adopted[1]!;
    expect(alpha8[20 * 60 + 2]).toBe(0);    // left half, white background: still protected
    expect(alpha8[20 * 60 + 22]).toBe(255); // left half, subject: graded
    expect(alpha8[20 * 60 + 38]).toBe(0);   // right half, subject: outside the named side
    for (let index = 0; index < alpha8.length; index++) expect(alpha8[index]!).toBeLessThanOrEqual(adopted[0]!.alpha8[index]!);
    expect(Array.from((await forKeep!(new AbortController().signal))!)).toEqual(Array.from(alpha8));
    // Nothing is left on the whole photo, so no part of the look reaches the background.
    expect(left.operations.length).toBeGreaterThan(0);
    expect(left.operations.every(op => op.scope.kind === 'region')).toBe(true);
    expect(left.operations.some(op => op.scope.kind === 'region' && op.scope.regionId === 'area-1')).toBe(true);
    // A warmer follow-up steers the current intersection without extending it to the rest of the subject.
    const warmer = await follow('warmer');
    expect(warmer.operations.length).toBeGreaterThan(0);
    expect(warmer.operations.every(op => op.scope.kind === 'region' && op.scope.regionId === 'area-1')).toBe(true);
    expect(warmer.regions.map(region => region.regionId)).toEqual(['area-1']);
    // An explicit whole-photo choice then drops both masks, and a side named afterwards is no longer narrowed.
    const everywhere = await follow('the whole photo instead');
    expect(everywhere.operations.every(op => op.scope.kind === 'whole-photo')).toBe(true);
    await follow('only the left side');
    expect(adopted.map(item => item.target)).toEqual(['subject', 'left', 'left']);
    expect(adopted[2]!.alpha8[20 * 60 + 2]).toBe(255);
  });

  it('replaces a non-white background with an editable solid or transparent fill', async () => {
    const colored = fixture(40, 30);
    const tealData = new Uint8Array(40 * 30 * 4);
    const subjectAlpha = new Uint8Array(40 * 30);
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 40; x++) {
        const inside = x >= 12 && x < 28 && y >= 6 && y < 26;
        subjectAlpha[y * 40 + x] = inside ? 255 : 0;
        tealData.set(inside ? [190, 140, 115, 255] : [40, 125, 130, 255], (y * 40 + x) * 4);
      }
    }
    colored.environment.renderer = {
      captureCompositeSample: () => ({ width: 40, height: 30, data: tealData }),
      deepColorReadbackSupported: () => false,
    } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha: subjectAlpha, method: 'portrait' });
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(colored.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
      const region = {
        regionId: 'bg-replace',
        acceptanceId: 'bg-accept',
        source: attempt.source,
        referenceBranchId: 'b',
        referenceFrameId: 'f',
        width: 40,
        height: 30,
        mapping: 'identity-v1' as const,
        maskGeneration: 0,
        maskDigest: reviewedSelectionAlpha8DigestV1(40, 30, alpha8)!,
        provenance: 'local-match' as const,
        polarity: 'edit-inside' as const,
      };
      capability = issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    colored.adapter.getSubjectBackgroundCapability = () => capability;
    await colored.session.admitSource(colored.document);
    colored.session.client.dispatch({ type: 'submit', text: 'make the background white', context: colored.session.client.getView().inputContext });
    await waitForState(() => expect(colored.session.client.getView().publicationReview).not.toBeNull());
    expect(colored.session.client.getView().currentDraft!.graph.operations).toEqual([
      expect.objectContaining({
        kind: 'color-fill',
        opacityPermille: 1000,
        redByte: 255,
        greenByte: 255,
        blueByte: 255,
        transparentPermille: 0,
      }),
    ]);
    expect(colored.session.client.getView().reply).toMatchObject({ kind: 'draft', text: 'Made the background white.' });

    // Steer to named colour ("light grey") and then "transparent".
    colored.session.client.dispatch({ type: 'steer', text: 'make the background light grey', context: colored.session.client.getView().inputContext! });
    await waitForState(() => expect(colored.session.client.getView().reply).toMatchObject({ kind: 'draft', text: 'Made the background light grey.' }));
    expect(colored.session.client.getView().currentDraft!.graph.operations).toEqual([
      expect.objectContaining({ kind: 'color-fill', redByte: 226, greenByte: 228, blueByte: 231, transparentPermille: 0 }),
    ]);

    colored.session.client.dispatch({ type: 'steer', text: 'make the background transparent', context: colored.session.client.getView().inputContext! });
    await waitForState(() => expect(colored.session.client.getView().reply).toMatchObject({ kind: 'draft', text: 'Made the background transparent.' }));
    expect(colored.session.client.getView().currentDraft!.graph.operations).toEqual([
      expect.objectContaining({ kind: 'color-fill', opacityPermille: 1000, transparentPermille: 1000 }),
    ]);
  });

  it.each(['No, keep the bag, not the woman', 'The bag is the product, put it on white instead'])(
    'keeps gentle cleanup on a light backdrop until the subject is corrected with “%s”', async correction => {
      const nearWhite = fixture(40, 30);
      const whiteData = new Uint8Array(40 * 30 * 4);
      const subjectAlpha = new Uint8Array(40 * 30);
      for (let y = 0; y < 30; y++) {
        for (let x = 0; x < 40; x++) {
          const inside = x >= 12 && x < 28 && y >= 6 && y < 26;
          subjectAlpha[y * 40 + x] = inside ? 255 : 0;
          whiteData.set(inside ? [190, 50, 50, 255] : [242, 242, 240, 255], (y * 40 + x) * 4);
        }
      }
      nearWhite.environment.renderer = {
        captureCompositeSample: () => ({ width: 40, height: 30, data: whiteData }),
        deepColorReadbackSupported: () => false,
      } as unknown as Compositor;
      subjectCutout.compute.mockResolvedValue({ alpha: subjectAlpha, method: 'portrait' });
      let whiteCap: SubjectBackgroundCapabilityV1 | undefined;
      const whiteRegions: CreativeAssignmentRegionV1[] = [];
      vi.mocked(nearWhite.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, alpha8 }) => {
        const region = {
          regionId: `bg-clean-${whiteRegions.length}`,
          acceptanceId: `bg-clean-accept-${whiteRegions.length}`,
          source: attempt.source,
          referenceBranchId: 'b',
          referenceFrameId: 'f',
          width: 40,
          height: 30,
          mapping: 'identity-v1' as const,
          maskGeneration: 0,
          maskDigest: reviewedSelectionAlpha8DigestV1(40, 30, alpha8)!,
          provenance: 'local-match' as const,
          polarity: 'edit-inside' as const,
        };
        whiteRegions.push(region);
        whiteCap = issueSubjectBackgroundCapabilityV1(attempt, whiteRegions) ?? undefined;
        return { code: 'accepted', region, capability: whiteCap! };
      });
      nearWhite.adapter.getSubjectBackgroundCapability = () => whiteCap;
      await nearWhite.session.admitSource(nearWhite.document);
      nearWhite.session.client.dispatch({ type: 'submit', text: 'make the background white', context: nearWhite.session.client.getView().inputContext });
      await waitForState(() => expect(nearWhite.session.client.getView().publicationReview).not.toBeNull());
      expect(nearWhite.session.client.getView().currentDraft!.graph.operations.map(op => op.kind)).toEqual(['exposure', 'vibrance']);
      expect(nearWhite.session.client.getView().reply).toMatchObject({ kind: 'draft', text: 'Made the background cleaner and whiter.' });
      const steerCorrection = () => nearWhite.session.client.dispatch({ type: 'steer', text: correction,
        context: nearWhite.session.client.getView().inputContext! });
      expect(steerCorrection().code).toBe('accepted');
      await waitForState(() => expect(nearWhite.session.client.getView().reply).toMatchObject({ kind: 'hint', reason: 'needs-area' }));
      expect(nearWhite.session.client.getView().currentDraft!.graph.operations.map(op => op.kind)).toEqual(['exposure', 'vibrance']);

      const width = 40, height = 30;
      const pickedBag = Float32Array.from(subjectAlpha, (_, i) => i % width >= 2 && i % width < 10 && i >= 6 * width && i < 26 * width ? 1 : 0);
      setAskMarkedArea({ documentId: nearWhite.document.id, revision: nearWhite.document.revision, width, height }, pickedBag);
      expect(steerCorrection().code).toBe('accepted');
      await waitForState(() => expect(nearWhite.session.client.getView().execution).toBe('idle'));
      expect(nearWhite.session.client.getView().currentDraft?.graph.operations).toMatchObject([{
        kind: 'color-fill', opacityPermille: 1000, redByte: 255, greenByte: 255, blueByte: 255,
        scope: { kind: 'region', regionId: 'bg-clean-1' },
      }]);
      const binding = vi.mocked(nearWhite.adapter.adoptLocalSubjectBackground).mock.calls[1]![0];
      for (const mask of [binding.alpha8, await binding.forKeep!(new AbortController().signal)]) {
        expect(mask).toEqual(Uint8Array.from(pickedBag, value => value === 1 ? 0 : 255));
      }
    },
  );
});

describe('Ask one-gesture marked region drafts and follow-ups', () => {
  it('prompts "Drag over the eyes", adopts the feathered stroke once, and steers "more", "a bit less", and "also brighten them"', async () => {
    const f = fixture(20, 12);
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    f.adapter.getSubjectBackgroundCapability = () => capability;
    f.adapter.adoptLocalMarkedRegion = vi.fn(async ({ attempt, alpha8 }) => {
      const region: CreativeAssignmentRegionV1 = {
        regionId: 'eyes-region',
        acceptanceId: 'eyes-acceptance',
        source: attempt.source,
        referenceBranchId: 'source-branch',
        referenceFrameId: 'source-frame',
        width: attempt.source.width,
        height: attempt.source.height,
        mapping: 'identity-v1',
        maskGeneration: 0,
        maskDigest: reviewedSelectionAlpha8DigestV1(attempt.source.width, attempt.source.height, alpha8)!,
        provenance: 'drawn',
        polarity: 'edit-inside',
      };
      capability = issueSubjectBackgroundCapabilityV1(attempt, [region])!;
      return { code: 'accepted' as const, region, capability };
    });

    expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
    expect(f.session.client.dispatch({
      type: 'submit',
      text: 'sharpen the eyes',
      context: f.session.client.getView().inputContext,
    }).code).toBe('accepted');

    await waitForState(() => {
      const view = f.session.client.getView();
      expect(view.execution).toBe('idle');
      expect(view.reply).toEqual({ kind: 'hint', reason: 'needs-area', text: 'Drag over the eyes' });
    });

    // Simulate one feathered drag across the eyes
    const feathered = new Float32Array(20 * 12);
    for (let y = 3; y <= 6; y += 1) {
      for (let x = 5; x <= 14; x += 1) {
        feathered[y * 20 + x] = y === 3 || y === 6 ? 0.5 : 1;
      }
    }
    setAskMarkedArea(
      { documentId: f.document.id, revision: f.document.revision, width: 20, height: 12 },
      feathered,
    );

    expect(f.session.client.dispatch({
      type: 'submit',
      text: 'sharpen the eyes',
      context: f.session.client.getView().inputContext,
    }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    expect(f.adapter.adoptLocalMarkedRegion).toHaveBeenCalledTimes(1);
    expect(f.session.client.getView().reply?.text).toBe('Sharper, +90%');
    expect(f.session.subjectBackground?.hasDraft?.()).toBe(true);
    expect(f.session.protection.getView().unavailable).toBe('no-area');
    expect(f.session.client.getView().currentDraft?.graph.operations).toMatchObject([
      { kind: 'sharpen', scalePermille: 900, scope: { kind: 'region', regionId: 'eyes-region' } },
    ]);

    // Follow-ups reuse the exact same region without re-adopting
    for (const [words, expectedOps] of [
      ['more', [{ kind: 'sharpen', scalePermille: 1350, scope: { kind: 'region', regionId: 'eyes-region' } }]],
      ['a bit less', [{ kind: 'sharpen', scalePermille: 1200, scope: { kind: 'region', regionId: 'eyes-region' } }]],
      ['also brighten them', [
        { kind: 'exposure', exposureMilliEv: 350, scope: { kind: 'region', regionId: 'eyes-region' } },
        { kind: 'sharpen', scalePermille: 1200, scope: { kind: 'region', regionId: 'eyes-region' } },
      ]],
    ] as const) {
      const beforeDigest = f.session.client.getView().currentDraft?.graphDigest;
      expect(f.session.client.dispatch({
        type: 'steer',
        text: words,
        context: f.session.client.getView().inputContext!,
      }).code).toBe('accepted');
      await waitForState(() => {
        const view = f.session.client.getView();
        expect(view.execution).toBe('idle');
        expect(view.currentDraft?.graphDigest).not.toBe(beforeDigest);
      });
      expect(f.session.client.getView().currentDraft?.graph.operations).toMatchObject(expectedOps);
    }
    expect(f.adapter.adoptLocalMarkedRegion).toHaveBeenCalledTimes(1);
  });
});

it('drafts an explicit studio mood on the whole photograph with matching subject-relative vignette evidence', async () => {
  const f = fixture(60, 40);
  const data = new Uint8Array(60 * 40 * 4).fill(255);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 25; x++) data.set([90, 130, 60, 255], (y * 60 + x) * 4);
  f.environment.renderer = { captureCompositeSample: () => ({ width: 60, height: 40, data }), deepColorReadbackSupported: () => false } as unknown as Compositor;
  await f.session.admitSource(f.document);
  f.session.client.dispatch({ type: 'submit', text: 'cinematic', context: f.session.client.getView().inputContext });
  await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
  const graph = f.session.client.getView().currentDraft!.graph;
  expect(graph.operations.every(op => op.scope.kind === 'whole-photo')).toBe(true);
  expect(graph.operations.find(op => op.kind === 'vignette')).toMatchObject({ centerXPermille: 292, centerYPermille: 500, radiusXPermille: 375, radiusYPermille: 750 });
  expect(f.adapter.adoptLocalSubjectBackground).not.toHaveBeenCalled();
  expect(f.adapter.keep).not.toHaveBeenCalled();
});


it('refuses label-colour treatments before rendering and rechecks a new project protection at Keep', async () => {
  const f = fixture();
  const review = await f.ready();
  const previous = useLibraryStore.getState();
  useLibraryStore.setState({ hubProjectId: 'brief-protected', projects: [{ id: 'brief-protected', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: '', keep: ['Never change label colours'], avoid: [], successChecks: [], updatedAt: 1 } }] });
  try {
    expect(await f.session.keep(review)).toMatchObject({ code: 'refused', reason: 'unsupported' });
    expect(f.adapter.keep).not.toHaveBeenCalled();
    vi.mocked(f.adapter.native.prepare).mockClear();
    f.session.client.dispatch({ type: 'steer', text: 'Make it cooler', context: f.session.client.getView().inputContext! });
    await waitForState(() => expect(f.session.client.getView().refusal).toBe('unsupported'));
    expect(f.session.subjectBackground!.getRefusalCause!()).toBe('project');
    expect(f.adapter.native.prepare).not.toHaveBeenCalled();
  } finally { useLibraryStore.setState({ hubProjectId: previous.hubProjectId, projects: previous.projects }); }
});


it('keeps the cause of a layout it cannot draft: no product found, with no subject failure recorded', async () => {
  const f = fixture(60, 40);
  const rgba = new Uint8Array(60 * 40 * 4).fill(255);
  f.environment.renderer = { captureCompositeSample: () => ({ width: 60, height: 40, data: rgba }),
    deepColorReadbackSupported: () => false } as unknown as Compositor;
  subjectCutout.compute.mockResolvedValue(null);
  await f.session.admitSource(f.document);
  f.session.client.dispatch({ type: 'submit', text: 'add a floor shadow', context: f.session.client.getView().inputContext });
  await vi.waitFor(() => expect(f.session.client.getView().refusal).toBe('unsupported'));
  expect(f.session.subjectBackground!.getRefusalCause!()).toBe('no-product');
  expect(f.session.subjectBackground!.getFailure!()).toBeNull();
});

describe('a standing project instruction against what the request does to this photo', () => {
  const WHITE = 'Keep the background white', NEVER_WHITE = 'Background must never be white', LABELS = 'Never change label colours';
  const PHOTOS = { white: [255, 255, 255], 'near white': [238, 236, 230], teal: [40, 125, 130], blue: [0, 0, 255] } as const;
  /** A 60 × 40 product shot with its subject at x 20..39, y 10..29, asked one thing under one instruction. */
  async function ask(instruction: string | null, photo: keyof typeof PHOTOS, text: string, then?: string) {
    const f = fixture(60, 40);
    const data = new Uint8Array(60 * 40 * 4), alpha = new Uint8Array(60 * 40);
    for (let i = 0; i < alpha.length; i++) {
      const x = i % 60, y = Math.floor(i / 60), inside = x >= 20 && x < 40 && y >= 10 && y < 30;
      alpha[i] = inside ? 255 : 0;
      data.set([...(inside ? [150, 40, 60] : PHOTOS[photo]), 255], i * 4);
    }
    f.environment.renderer = { captureCompositeSample: () => ({ width: 60, height: 40, data }), deepColorReadbackSupported: () => false } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    const regions: CreativeAssignmentRegionV1[] = [];
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, target, alpha8 }) => {
      const region = { regionId: `${target}-${regions.length}`, acceptanceId: `acceptance-${regions.length}`, source: attempt.source,
        referenceBranchId: 'area-source', referenceFrameId: 'area-frame', width: 60, height: 40, mapping: 'identity-v1' as const, maskGeneration: 0,
        maskDigest: reviewedSelectionAlpha8DigestV1(60, 40, alpha8)!, provenance: 'local-match' as const, polarity: 'edit-inside' as const };
      regions.push(region);
      capability = issueSubjectBackgroundCapabilityV1(attempt, regions) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    const previous = useLibraryStore.getState();
    useLibraryStore.setState({ hubProjectId: 'ruled', projects: [{ id: 'ruled', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [],
      brief: { objective: '', keep: instruction ? [instruction] : [], avoid: [], successChecks: [], updatedAt: 1 } }] });
    try {
      await f.session.admitSource(f.document);
      const view = () => f.session.client.getView();
      const settled = () => vi.waitFor(() => {
        expect(view().execution).toBe('idle');
        expect(view().refusal !== null || view().publicationReview !== null).toBe(true);
      });
      f.session.client.dispatch({ type: 'submit', text, context: view().inputContext });
      await settled();
      if (then) {
        expect(view().refusal).toBeNull();
        f.session.client.dispatch({ type: 'steer', text: then, context: view().inputContext! });
        await vi.waitFor(() => expect(view().execution).not.toBe('idle'));
        await settled();
      }
      const review = view().publicationReview;
      if (!view().refusal && review) {
        await f.session.keep(review);
        expect(f.adapter.keep).toHaveBeenCalledOnce();
      } else expect(f.adapter.keep).not.toHaveBeenCalled();
      expect(f.adapter.captureProviderImage).not.toHaveBeenCalled();
      return view().refusal ?? 'drafted';
    } finally { useLibraryStore.setState({ hubProjectId: previous.hubProjectId, projects: previous.projects }); }
  }

  it.each<[string, keyof typeof PHOTOS, string, 'drafted' | 'unsupported']>([
    [WHITE, 'teal', 'White background', 'drafted'],
    [WHITE, 'near white', 'White background', 'drafted'],
    [WHITE, 'white', 'White background', 'drafted'],
    [WHITE, 'teal', 'make the background pure white', 'drafted'],
    [WHITE, 'near white', 'whiten the background', 'drafted'],
    [WHITE, 'blue', 'White background', 'drafted'],
    // Less colour turns a strong backdrop dark, so on one the lift beside it is not enough.
    [WHITE, 'blue', 'whiten the background', 'unsupported'],
    [WHITE, 'teal', 'whiten the background', 'unsupported'],
    [WHITE, 'teal', 'brighten the background', 'drafted'],
    [WHITE, 'white', 'make it warmer', 'drafted'],
    [WHITE, 'teal', 'make the background light grey', 'unsupported'],
    [WHITE, 'teal', 'make the background off white', 'unsupported'],
    [WHITE, 'white', 'make the background black', 'unsupported'],
    [WHITE, 'white', 'make the background transparent', 'unsupported'],
    [WHITE, 'white', 'darken the background', 'unsupported'],
    [WHITE, 'near white', 'darken the background', 'unsupported'],
    [WHITE, 'teal', 'blur the background', 'unsupported'],
    [WHITE, 'teal', 'make it warmer', 'unsupported'],
    [WHITE, 'teal', 'White background and make it warmer', 'unsupported'],
    [NEVER_WHITE, 'teal', 'White background', 'unsupported'],
    [NEVER_WHITE, 'teal', 'whiten the background', 'unsupported'],
    [LABELS, 'teal', 'White background', 'unsupported'],
    [LABELS, 'teal', 'make the product green', 'unsupported'],
    [LABELS, 'white', 'make it warmer', 'unsupported'],
  ])('“%s”, %s background, “%s”: %s', async (instruction, photo, text, outcome) => {
    // Without the instruction every one of these drafts, so a refusal below is the instruction's.
    expect(await ask(null, photo, text)).toBe('drafted');
    expect(await ask(instruction, photo, text)).toBe(outcome);
  });

  it('judges a follow-up on the whitened draft the same way', async () => {
    expect(await ask(WHITE, 'teal', 'White background', 'make the background light grey')).toBe('unsupported');
    expect(await ask(WHITE, 'teal', 'White background', 'make the background pure white')).toBe('drafted');
  });
});


it('does not turn an ordinary editor marquee into a confirmed subject', async () => {
  const f = fixture(60, 40);
  const selection = rasterizeRectangle({ x: 10, y: 5, w: 40, h: 30 }, { width: 60, height: 40, antialias: false });
  const document = { ...f.document, selection };
  f.environment.document = document;
  useEditorStore.setState({ document });
  const rgba = new Uint8Array(60 * 40 * 4).fill(255);
  f.environment.renderer = { captureCompositeSample: () => ({ width: 60, height: 40, data: rgba }),
    deepColorReadbackSupported: () => false } as unknown as Compositor;
  subjectCutout.compute.mockResolvedValue(null);
  await f.session.admitSource(document);
  f.session.client.dispatch({ type: 'submit', text: 'make the background white', context: f.session.client.getView().inputContext });
  await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
  expect(f.adapter.adoptLocalSubjectBackground).not.toHaveBeenCalled();
  expect(f.session.client.getView().currentDraft).toBeNull();
  expect(useEditorStore.getState().document?.selection).toBe(selection);
});

// Lane areafix: on a photo whose subject cannot be found (a layered photo after a Keep), “behind it” with a marquee
// asked to click the subject although the selection already says where it is.
it.each(['brighten the background behind it', 'darken the background behind this', 'blur the background behind it'])(
  '“%s” with an editor marquee and no subject match takes the background outside the marquee', async text => {
    const f = fixture(60, 40);
    const selection = rasterizeRectangle({ x: 10, y: 5, w: 40, h: 30 }, { width: 60, height: 40, antialias: false });
    const document = { ...f.document, selection };
    f.environment.document = document;
    useEditorStore.setState({ document });
    const rgba = new Uint8Array(60 * 40 * 4).fill(255);
    f.environment.renderer = { captureCompositeSample: () => ({ width: 60, height: 40, data: rgba }),
      deepColorReadbackSupported: () => false } as unknown as Compositor;
    subjectCutout.compute.mockResolvedValue(null);
    await f.session.admitSource(document);
    f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext });
    await waitForState(() => expect(f.adapter.adoptLocalSubjectBackground).toHaveBeenCalled());
    const { target, alpha8 } = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls[0]![0];
    expect(target).toBe('background');
    expect([alpha8[0], alpha8[20 * 60 + 30]]).toEqual([255, 0]);
    expect(useEditorStore.getState().document?.selection).toBe(selection);
  });

it('“make the background behind it white” takes the marquee as the mark where contrast alone found the product', async () => {
  const f = fixture(60, 40);
  const selection = rasterizeRectangle({ x: 10, y: 5, w: 40, h: 30 }, { width: 60, height: 40, antialias: false });
  const document = { ...f.document, selection };
  f.environment.document = document;
  useEditorStore.setState({ document });
  // The outline runs through the product: only its left half is found.
  const rgba = new Uint8Array(60 * 40 * 4), alpha = new Uint8Array(60 * 40);
  for (let i = 0; i < alpha.length; i += 1) {
    const x = i % 60, y = (i - x) / 60, inside = x >= 10 && x < 50 && y >= 5 && y < 35;
    rgba.set(inside ? [200, 40, 30, 255] : [60, 90, 70, 255], i * 4);
    if (inside && x < 30) alpha[i] = 255;
  }
  f.environment.renderer = { captureCompositeSample: () => ({ width: 60, height: 40, data: rgba }),
    deepColorReadbackSupported: () => false } as unknown as Compositor;
  subjectCutout.compute.mockResolvedValue({ alpha, method: 'contrast' });
  await f.session.admitSource(document);
  f.session.client.dispatch({ type: 'submit', text: 'make the background behind it white', context: f.session.client.getView().inputContext });
  await waitForState(() => expect(f.adapter.adoptLocalSubjectBackground).toHaveBeenCalled());
  const { target, alpha8, forKeep } = vi.mocked(f.adapter.adoptLocalSubjectBackground).mock.calls[0]![0];
  expect(target).toBe('background');
  expect([alpha8[0], alpha8[20 * 60 + 15], alpha8[20 * 60 + 45]]).toEqual([255, 0, 0]);
  expect(await forKeep!(new AbortController().signal)).toEqual(alpha8);
});

it.each([
  ['Brighten just this selected area', ['exposure']],
  ['make this area much brighter', ['exposure']],
  ['make it brighter', ['exposure']],
  ['make it warmer and sharper', ['temperature', 'sharpen']],
  ['increase contrast', ['brightness-contrast']],
  ['more saturation', ['vibrance']],
  ['more clarity', ['clarity']],
  ['blur it', ['gaussian-blur']],
  ['add a vignette', ['vignette']],
  ['add grain', ['film-grain']],
  ['sepia', ['sepia']],
  ['add glow', ['glow']],
  ['invert the colours', ['invert']],
  ['lift shadows', ['shadows-highlights']],
  ['darker blues', ['color-range']],
  ['teal and orange', ['split-tone']],
  ['cinematic', ['curves', 'temperature', 'vibrance', 'vignette', 'split-tone']],
])('drafts "%s" inside the existing feathered marquee', async (words, kinds) => {
  const f = fixture(20, 12);
  const selection = featherSelection(rasterizeRectangle({ x: 5, y: 3, w: 10, h: 4 },
    { width: 20, height: 12, antialias: false }), 2);
  const document = { ...f.document, selection };
  f.environment.document = document;
  useEditorStore.setState({ document });
  let capability: SubjectBackgroundCapabilityV1 | undefined;
  f.adapter.getSubjectBackgroundCapability = () => capability;
  const adopt = vi.fn<NonNullable<CreativePartnerCandidateAdapterV1['adoptLocalMarkedRegion']>>(async ({ attempt, alpha8 }) => {
    const region: CreativeAssignmentRegionV1 = {
      regionId: 'marquee-region', acceptanceId: 'marquee-acceptance', source: attempt.source,
      referenceBranchId: 'source-branch', referenceFrameId: 'source-frame',
      width: 20, height: 12, mapping: 'identity-v1', maskGeneration: 0,
      maskDigest: reviewedSelectionAlpha8DigestV1(20, 12, alpha8)!,
      provenance: 'drawn', polarity: 'edit-inside',
    };
    capability = issueSubjectBackgroundCapabilityV1(attempt, [region])!;
    return { code: 'accepted', region, capability };
  });
  f.adapter.adoptLocalMarkedRegion = adopt;

  expect(await f.session.admitSource(document)).toEqual({ code: 'admitted' });
  expect(f.session.client.dispatch({
    type: 'submit', text: words, context: f.session.client.getView().inputContext,
  }).code).toBe('accepted');
  await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));

  expect(adopt).toHaveBeenCalledOnce();
  expect(adopt.mock.calls[0]?.[0].alpha8)
    .toEqual(Uint8Array.from(selection.data, value => Math.round(value * 255)));
  expect(f.session.client.getView().currentDraft?.graph.operations).toMatchObject(
    kinds.map(kind => ({ kind, scope: { kind: 'region', regionId: 'marquee-region' } })),
  );
  expect(f.session.selectedArea.getView()).toMatchObject({ regionId: 'marquee-region', target: 'selected-area' });
  expect(f.session.client.getView().publicationReview).not.toBeNull();
  expect(f.adapter.keep).not.toHaveBeenCalled();
  expect(f.environment.history.undoStack).toHaveLength(0);
  expect(useEditorStore.getState().document).toBe(document);
});

it.each(['no selection', 'detached selection', 'explicit whole photo', 'including the background'])(
  'uses the same whole-photo exposure with %s',
  async scenario => {
    const f = fixture(20, 12);
    const selection = scenario === 'no selection' ? null
      : rasterizeRectangle({ x: 5, y: 3, w: 10, h: 4 }, { width: 20, height: 12 });
    const document = { ...f.document, selection };
    f.environment.document = document;
    useEditorStore.setState({ document });
    if (scenario === 'detached selection') clearAskMarkedArea(document);
    const adopt = vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const }));
    f.adapter.adoptLocalMarkedRegion = adopt;
    expect(await f.session.admitSource(document)).toEqual({ code: 'admitted' });
    const text = scenario === 'explicit whole photo' ? 'make the whole photo brighter'
      : scenario === 'including the background' ? 'make it brighter including the background' : 'make it brighter';
    expect(f.session.client.dispatch({ type: 'submit', text, context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
    expect(f.session.client.getView().currentDraft?.graph).toMatchObject({
      regions: [], operations: [{ kind: 'exposure', exposureMilliEv: 350, scope: { kind: 'whole-photo' } }],
    });
    expect(adopt).not.toHaveBeenCalled();
  },
);

describe('Ask looks that leave a part of the photo out', () => {
  const W = 60, H = 40, INSIDE = 20 * W + 30;
  /** A subject at x 20..39, y 10..29 on a busy scene (no automatic protection) or on white. */
  async function open(backdrop: 'busy' | 'white', cutout: 'found' | 'none' = 'found') {
    const f = fixture(W, H);
    const data = new Uint8Array(W * H * 4).fill(255), alpha = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const inside = x >= 20 && x < 40 && y >= 10 && y < 30;
      if (inside) alpha[y * W + x] = 255;
      if (inside) data.set([90, 130, 60, 255], (y * W + x) * 4);
      else if (backdrop === 'busy') data.set([(x * 37 + y * 11) % 200, (x * 13 + y * 53) % 180, (x * 71 + y * 29) % 160, 255], (y * W + x) * 4);
    }
    subjectCutout.compute.mockResolvedValue(cutout === 'found' ? { alpha, method: 'portrait' } : null);
    f.environment.renderer = { captureCompositeSample: () => ({ width: W, height: H, data }), deepColorReadbackSupported: () => false } as unknown as Compositor;
    const adopted: { target: string; alpha8: Uint8Array; region: CreativeAssignmentRegionV1 }[] = [];
    let capability: SubjectBackgroundCapabilityV1 | undefined;
    vi.mocked(f.adapter.adoptLocalSubjectBackground).mockImplementation(async ({ attempt, target, alpha8 }) => {
      const n = adopted.length;
      const region = { regionId: `part-${n}`, acceptanceId: `part-acceptance-${n}`, source: attempt.source,
        referenceBranchId: 'part-source', referenceFrameId: 'part-frame', width: W, height: H,
        mapping: 'identity-v1' as const, maskGeneration: 0, maskDigest: reviewedSelectionAlpha8DigestV1(W, H, alpha8)!,
        provenance: 'local-match' as const, polarity: 'edit-inside' as const };
      adopted.push({ target, alpha8: alpha8.slice(), region });
      capability = issueSubjectBackgroundCapabilityV1(attempt, adopted.map(item => item.region)) ?? undefined;
      return { code: 'accepted', region, capability: capability! };
    });
    f.adapter.getSubjectBackgroundCapability = () => capability;
    await f.session.admitSource(f.document);
    const view = () => f.session.client.getView();
    const say = async (text: string) => {
      const type = view().currentDraft ? 'steer' as const : 'submit' as const;
      expect(f.session.client.dispatch({ type, text, context: view().inputContext! } as Parameters<typeof f.session.client.dispatch>[0]).code).toBe('accepted');
      expect(view().execution).not.toBe('idle');
      await vi.waitFor(() => expect(['idle', 'awaiting-choice']).toContain(view().execution));
      return view();
    };
    /** Total change per operation kind at a pixel, through the masks the draft really uses. */
    const reaches = (index: number) => (view().currentDraft?.graph.operations ?? []).filter(operation => {
      const { scope } = operation;
      return scope.kind === 'whole-photo' || (adopted.find(item => item.region.regionId === scope.regionId)?.alpha8[index] ?? 0) > 0;
    }).map(operation => operation.kind);
    return { f, adopted, view, say, reaches };
  }

  const LOOKS = ['darken it', 'brighten it', 'make it warmer', 'make it black and white', 'more contrast', 'make it cinematic'];
  const LEAVES_BACKGROUND = ['but not the background', 'except the background', 'but keep the background as it is', 'without touching the background'];

  it.each(LOOKS.flatMap(look => LEAVES_BACKGROUND.map(words => [`${look} ${words}`])))('keeps the background as it was for “%s”', async text => {
    const { say, reaches, view } = await open('busy');
    await say(text);
    expect(view().currentDraft).not.toBeNull();
    expect(reaches(INSIDE).length).toBeGreaterThan(0);
    expect(reaches(0)).toEqual([]);
  });

  it.each(['darken it, but not the product', 'make it warmer, but keep the subject as it is', 'whiten it, but not the product'])('keeps the product as it was for “%s”', async text => {
    for (const backdrop of ['busy', 'white'] as const) {
      const { say, reaches } = await open(backdrop);
      await say(text);
      expect(reaches(0).length, backdrop).toBeGreaterThan(0);
      expect(reaches(INSIDE), backdrop).toEqual([]);
    }
  });

  it('uses the one automatic mask on a white backdrop', async () => {
    const { say, reaches, adopted } = await open('white');
    await say('darken it, but not the background');
    expect(adopted.map(item => item.target)).toEqual(['subject']);
    expect(reaches(0)).toEqual([]);
    expect(reaches(INSIDE)).toEqual(['exposure']);
  });

  it('keeps a look on the product when another part of the message cannot be done, and names that part', async () => {
    const { say, reaches, view } = await open('white');
    await say('brighten it and make it amazing');
    expect(reaches(0)).toEqual([]);
    expect(reaches(INSIDE)).toEqual(['exposure']);
    expect(view().reply).toMatchObject({ kind: 'draft', skipped: ['make it amazing'] });
    const busy = await open('busy');
    await busy.say('brighten it and make it amazing, but not the background');
    expect(busy.reaches(0)).toEqual([]);
    expect(busy.reaches(INSIDE)).toEqual(['exposure']);
    expect(busy.view().reply).toMatchObject({ kind: 'draft', skipped: ['make it amazing'] });
  });

  it.each(['make it warmer', 'brighten it'])('moves only this message, and leaves an earlier “%s” where it was', async first => {
    const { say, reaches, view, adopted } = await open('busy');
    await say(first);
    const earlier = view().currentDraft!.graph.operations;
    expect(earlier.every(operation => operation.scope.kind === 'whole-photo')).toBe(true);
    await say('darken it, but not the background');
    const { operations } = view().currentDraft!.graph;
    // The background keeps exactly the earlier look, on the same controls or not.
    expect(operations.filter(operation => operation.scope.kind === 'whole-photo')).toEqual(earlier);
    expect(reaches(0)).toEqual(earlier.map(operation => operation.kind));
    expect(adopted.map(item => item.target)).toEqual(['subject']);
    expect(reaches(INSIDE).length).toBeGreaterThan(earlier.length);
  });

  it.each([
    ['busy', 'none', 'darken it, but not the background', 'not the background'],
    ['busy', 'found', 'darken it, but not the label', 'not the label'],
  ] as const)('drafts nothing and asks when the part cannot be told apart (%s, %s: %s)', async (backdrop, cutout, text, asked) => {
    const { say, view } = await open(backdrop, cutout);
    await say(text);
    expect(view().currentDraft).toBeNull();
    expect(view().refusal).toBe('needs-clarification');
    expect(view().brief!.clauses.find(clause => clause.clauseId.endsWith('-protection'))?.wording).toBe(asked);
  });

  it('drafts a look and names the limit no mask can hold', async () => {
    const { say, view } = await open('white', 'found');
    await say('make it warmer, but keep the label readable');
    expect(view().currentDraft?.graph.operations.map(operation => operation.kind)).toEqual(['temperature']);
    expect(view().brief!.clauses.find(clause => clause.wording === 'keep the label readable')?.support).not.toBe('executable');
  });

  it('leaves an open draft as it was when a later exclusion cannot be served', async () => {
    const { say, view } = await open('busy', 'none');
    await say('make it warmer');
    const before = view().currentDraft!.graph;
    await say('darken it, but not the background');
    expect(view().currentDraft!.graph.operations).toEqual(before.operations);
  });

  it.each([['darken only the product', INSIDE, 0], ['more contrast only on the product', INSIDE, 0], ['make the background warmer', 0, INSIDE],
    ['brighter on the left side', 0, W - 1], ['darken the top half', 0, W * H - 1]] as const)('puts the look of “%s” where the words say, and nowhere else', async (text, on, off) => {
    const { say, reaches, view } = await open('busy');
    await say(text);
    expect(view().currentDraft).not.toBeNull();
    expect(reaches(on).length).toBeGreaterThan(0);
    expect(reaches(off)).toEqual([]);
  });

  it('puts each step of one message in its own place', async () => {
    const { say, reaches, view } = await open('busy');
    await say('brighter on the right and a bit warmer overall');
    expect(view().brief!.clauses.every(clause => clause.support === 'executable')).toBe(true);
    expect(reaches(0)).toContain('temperature');
    expect(reaches(0)).not.toContain('exposure');
    expect(reaches(W - 1)).toEqual(expect.arrayContaining(['exposure', 'temperature']));
  });

  it('moves the last look to the side named next, and leaves the look before it', async () => {
    const { say, reaches } = await open('busy');
    await say('make it warmer');
    await say('brighter on the right');
    await say('the other side');
    expect(reaches(W - 1)).toContain('temperature');
    expect(reaches(W - 1)).not.toContain('exposure');
    expect(reaches(0)).toEqual(expect.arrayContaining(['exposure', 'temperature']));
  });

  it('cuts a part out again when the adapter no longer admits the one from a dropped draft', async () => {
    const { f, adopted, say, reaches } = await open('busy');
    await say('brighter only on the product');
    await say('start over');
    const issued = f.adapter.getSubjectBackgroundCapability;
    f.adapter.getSubjectBackgroundCapability = () => adopted.length > 1 ? issued() : undefined;
    await say('warmer only on the product');
    expect(adopted.map(item => item.target)).toEqual(['subject', 'subject']);
    expect(reaches(INSIDE).length).toBeGreaterThan(0);
    expect(reaches(0)).toEqual([]);
  });

  it.each(['more contrast only on the product', 'more contrast, but not the background'])('still reads “%s” right after undoing the same control', async text => {
    const { say, view } = await open('busy');
    await say('brighten it');
    await say('more contrast');
    await say('undo that');
    await say(text);
    expect(view().reply).toMatchObject({ kind: 'draft' });
    expect(view().currentDraft!.graph.operations).toContainEqual(expect.objectContaining({
      kind: 'brightness-contrast', contrastPermille: 150, scope: { kind: 'region', regionId: 'part-0' } }));
  });

  it.each(['only the product', 'keep the background as it is', 'but not the background'])('moves an open look off the background on “%s”', async text => {
    const { say, reaches, view } = await open('busy');
    await say('darken it');
    const kinds = view().currentDraft!.graph.operations.map(operation => operation.kind);
    expect(reaches(0)).toEqual(kinds);
    await say(text);
    expect(reaches(0)).toEqual([]);
    expect(reaches(INSIDE)).toEqual(kinds);
  });
});

describe('WebGL context loss and restore', () => {
  afterEach(() => { useEditorStore.setState({ resourceBridge: null }); });

  it('resumes Ask cleanly across two consecutive graphics context loss and restore cycles on the same session', async () => {
    const f = fixture();
    useEditorStore.setState({ resourceBridge: f.environment.bridge });
    await f.ready();

    // Loss #1: CanvasView.handleContextLost clears resourceBridge before webglcontextlost reaches Ask's listener.
    const statusesDuringLoss: string[] = [];
    const stopObserving = f.session.client.subscribe(() => { statusesDuringLoss.push(f.session.client.getView().sourceStatus); });
    f.setAdmissionAvailable(false);
    useEditorStore.setState({ resourceBridge: null });
    f.loseContext();
    stopObserving();
    expect(statusesDuringLoss).not.toContain('changed');
    expect(statusesDuringLoss.at(-1)).toBe('unavailable');
    expect(f.session.contextLost?.()).toBe(true);
    expect(f.session.contextRestored?.()).toBe(false);
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'refused', reason: 'busy' });

    // Restore #1 on a new compositor and bridge.
    const secondBridge = {} as LayerResourceBridge;
    f.environment.bridge = secondBridge;
    f.environment.renderer = {} as Compositor;
    f.environment.contextGeneration += 1;
    f.setAdmissionAvailable(true);
    useEditorStore.setState({ resourceBridge: secondBridge });

    expect(f.session.contextLost?.()).toBe(false);
    expect(f.session.client.getView().sourceStatus).toBe('changed');
    expect(f.session.client.getView().refusal).not.toBe('needs-source');
    expect(f.session.contextRestored?.()).toBe(true);
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
    expect(f.session.contextRestored?.()).toBe(false);
    expect(f.session.client.getView().sourceStatus).toBe('current');

    expect(f.session.client.dispatch({ type: 'submit', text: 'Make it brighter', context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());

    // Loss #2 on the mounted replacement canvas: the initial webglcontextlost listener never fires again,
    // only resourceBridge transitions non-null -> null -> non-null.
    f.setAdmissionAvailable(false);
    useEditorStore.setState({ resourceBridge: null });
    expect(f.session.contextLost?.()).toBe(true);
    expect(f.session.client.getView().sourceStatus).toBe('unavailable');
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'refused', reason: 'busy' });

    // Restore #2 on a third compositor and bridge.
    const thirdBridge = {} as LayerResourceBridge;
    f.environment.bridge = thirdBridge;
    f.environment.renderer = {} as Compositor;
    f.environment.contextGeneration += 1;
    f.setAdmissionAvailable(true);
    useEditorStore.setState({ resourceBridge: thirdBridge });

    expect(f.session.contextLost?.()).toBe(false);
    expect(f.session.client.getView().sourceStatus).toBe('changed');
    expect(f.session.contextRestored?.()).toBe(true);
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
    expect(f.session.contextRestored?.()).toBe(false);
    expect(f.session.client.getView().sourceStatus).toBe('current');

    expect(f.session.client.dispatch({ type: 'submit', text: 'Make it cooler', context: f.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
  });

  it('keeps real publication recovery latched even if the graphics context is lost and restored', async () => {
    const f = fixture();
    useEditorStore.setState({ resourceBridge: f.environment.bridge });
    const review = await f.ready();
    vi.mocked(f.adapter.keep).mockRejectedValueOnce(new Error('uncertain commit'));
    expect(await f.session.keep(review)).toEqual({ code: 'uncertain', reviewId: review.reviewId });

    f.setAdmissionAvailable(false);
    useEditorStore.setState({ resourceBridge: null });
    f.loseContext();
    const nextBridge = {} as LayerResourceBridge;
    f.environment.bridge = nextBridge;
    f.environment.contextGeneration += 1;
    f.setAdmissionAvailable(true);
    useEditorStore.setState({ resourceBridge: nextBridge });

    expect(f.session.contextRestored?.()).toBe(false);
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'refused', reason: 'recovery-required' });
  });

  it('starts in contextLost when opened during an active graphics outage and clears once the bridge returns', async () => {
    const document = createBlankDocument(9, 5, 'Outage');
    const environment = { document, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer: {} as Compositor, documentEpoch: 0, contextGeneration: 2 };
    let available = false;
    useEditorStore.setState({ document, resourceBridge: null });
    const session = createCreativePartnerCanvasSessionV1({
      readEnvironment: () => available ? { ...environment } : null,
      previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })), previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })),
      awaitDisplayedTransientFrame: vi.fn(async () => null), liveFrame: () => null, markDirty: vi.fn(),
      requestRegion: vi.fn(async () => null), previewRegion: vi.fn(), subscribeRuntimeInvalidation: () => () => undefined,
    });
    sessions.push(session);

    expect(session.contextLost?.()).toBe(true);
    expect(await session.admitSource(document)).toEqual({ code: 'refused', reason: 'busy' });

    available = true;
    useEditorStore.setState({ resourceBridge: environment.bridge });
    expect(session.contextLost?.()).toBe(false);
    expect(await session.admitSource(document)).toEqual({ code: 'admitted' });
  });

  it('does not latch contextLost when closing the open document clears the bridge', () => {
    const f = fixture();
    useEditorStore.setState({ resourceBridge: f.environment.bridge });
    expect(f.session.contextLost?.()).toBe(false);
    useEditorStore.setState({ document: null, resourceBridge: null });
    expect(f.session.contextLost?.()).toBe(false);
  });
});
