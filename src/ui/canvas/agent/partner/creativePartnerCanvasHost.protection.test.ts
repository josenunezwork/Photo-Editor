import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentFrameV1,
  CreativeAssignmentGraphV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerCandidateAdapterV1, CreativePartnerCandidateAdapterDependenciesV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativePartnerCanvasSessionV1, type CreativePartnerCanvasDependenciesV1 } from './creativePartnerCanvasHost';
import type { CreativePartnerCanvasSessionV1 } from './creativePartnerCanvasTypes';

/**
 * These cases prove the ongoing protected appearance (CP0 §3, CP1 §9) against a mocked
 * native adapter. One thing is deliberately doubled: the capability-release gate, which
 * at this checkpoint still refuses a protected graph because the masked profile is not
 * yet promoted. The double strips ONLY the protection from the graph the real gate
 * scores, so every other rule it enforces — operations, region count, source tier,
 * ordering — is the real one, and these cases keep their meaning after the promotion.
 * Whether the registry actually admits a protection is pinned separately, by
 * `regionProtection.test.ts`, and proved on the product path by the browser journey.
 */
vi.mock('@/lib/automation/agent/creativePartner/capabilityRelease', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/agent/creativePartner/capabilityRelease')>();
  const unprotected = <T extends { graph: CreativeAssignmentGraphV1 }>(input: T): T => ({ ...input, graph: { ...input.graph, protection: null } });
  return { ...actual,
    creativeAssignmentOperationSupportV1: (input: Parameters<typeof actual.creativeAssignmentOperationSupportV1>[0]) =>
      actual.creativeAssignmentOperationSupportV1(unprotected(input)),
    creativeAssignmentGraphSupportV1: (input: Parameters<typeof actual.creativeAssignmentGraphSupportV1>[0]) =>
      actual.creativeAssignmentGraphSupportV1(unprotected(input)),
    CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1: { ...actual.CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1,
      'masked-pointwise-v1': { ...actual.CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1['masked-pointwise-v1'],
        hostEnabled: true, resourceQualifiedPixels: 3_000_000, admission: 'native-and-resource-qualified' as const } },
  };
});

const mocked = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@/ui/canvas/agent/creativePartnerCandidateAdapter', () => ({ createCreativePartnerCandidateAdapterV1: mocked.create }));
const sessions: CreativePartnerCanvasSessionV1[] = [];
afterEach(() => { for (const session of sessions.splice(0)) session.dispose(); vi.clearAllMocks(); });

const MASK_DIGEST = 'a8:9x5:45:1:2';
const DIGEST = 'd'.repeat(64);

function fixture() {
  const document = createBlankDocument(9, 5);
  const source = { ...creativeAssignmentSourceFixtureV1(), documentId: document.id, revision: document.revision };
  let frame: CreativeAssignmentFrameV1 | null = null;
  let frameSerial = 0;
  let frozen: NonNullable<CreativeAssignmentGraphV1['protection']> | null = null;
  let kept: ReturnType<CreativePartnerCandidateAdapterV1['readOnlyKeptGraph']> = null;
  let keptCurrent = true;
  let captureAvailable = true;
  let freezeOutcome: 'frozen' | 'capacity' = 'frozen';
  let protectionProof = true;
  let freezeSerial = 0;
  const retained = new Map<string, { attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1 }>();
  const rendered = (attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1) => {
    frame = { attempt, branchId: draft.branchId, frameId: `native-frame-${++frameSerial}`, graphDigest: draft.graphDigest,
      quality: 'exact' as const, renderGeneration: frameSerial };
    const binding = { attempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: frame.frameId,
      renderGeneration: frameSerial, quality: 'exact' as const, contextManifestDigest: null };
    const kinds = ['whole-photo-exact' as const, ...(draft.graph.regions.length > 0 ? ['preserve-complement' as const] : []),
      ...(draft.graph.protection && protectionProof ? ['protected-reference' as const] : [])];
    return { code: 'draft-ready' as const, draft, frame, evidence: kinds.map(kind => ({ evidenceId: `native-${kind}`, binding,
      clauseIds: [], channel: 'mechanical' as const, kind, status: 'proven' as const, proofDigest: DIGEST, reason: null })) };
  };
  const adapter: CreativePartnerCandidateAdapterV1 = {
    readOnlyKeptGraph: () => kept,
    prepareManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    acceptManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    admitDraftGraph: vi.fn<CreativePartnerCandidateAdapterV1['admitDraftGraph']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    captureProviderImage: vi.fn<CreativePartnerCandidateAdapterV1['captureProviderImage']>(async input => captureAvailable
      ? { code: 'captured', isCurrent: () => true,
        part: { partId: `part-${freezeSerial}`, role: 'derived', source, branchId: input.committedBranchId ?? null,
          frameId: 'anchor-frame', digest: DIGEST, width: 4, height: 3, bytes: 64 },
        capture: { partId: `part-${freezeSerial}`, dataUrl: `data:image/png;base64,appearance-${input.committedBranchId ?? 'none'}` } }
      : { code: 'refused', reason: 'proof-unavailable' }),
    captureComparison: vi.fn<CreativePartnerCandidateAdapterV1['captureComparison']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    getSource: () => source, isFrameCurrent: candidate => candidate === frame,
    adoptRegion: vi.fn<CreativePartnerCandidateAdapterV1['adoptRegion']>(async input => ({ code: 'accepted', region: input.region })),
    releaseRegion: vi.fn(),
    freezeProtection: vi.fn<CreativePartnerCandidateAdapterV1['freezeProtection']>(async input => {
      if (freezeOutcome === 'capacity') return { code: 'refused', reason: 'capacity' };
      frozen = { regionId: input.region.regionId, referenceBranchId: input.committedBranchId ?? 'none',
        referenceFrameId: `anchor-frame-${++freezeSerial}`, referenceGraphDigest: kept?.draft.graphDigest ?? DIGEST };
      return { code: 'frozen', protection: frozen };
    }),
    releaseProtection: vi.fn<CreativePartnerCandidateAdapterV1['releaseProtection']>(binding => {
      if (!frozen || binding.referenceFrameId !== frozen.referenceFrameId) return false;
      frozen = null; return true;
    }),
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
      return { reviewId: `native-review-${frameSerial}`, source, branchId, graphDigest: frame.graphDigest,
        finalFrameId: frame.frameId, proofDigests: [DIGEST], destination: 'active-document', count: 1 };
    }),
    keep: vi.fn<CreativePartnerCandidateAdapterV1['keep']>(async review => {
      const held = retained.get(review.branchId);
      if (!held) return { code: 'refused', reason: 'publication-refused', reviewId: review.reviewId };
      kept = { draft: held.draft, currentSource: source, publicationId: review.reviewId, commandId: review.reviewId, isCurrent: () => keptCurrent };
      return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId,
        anchor: { currentSource: source, publicationId: review.reviewId, commandId: review.reviewId, ownedGraphDigest: review.graphDigest } };
    }),
    dismissPreview: vi.fn(() => true), recoveryRequired: () => false, dispose: vi.fn(),
  };
  mocked.create.mockImplementation(async (deps: CreativePartnerCandidateAdapterDependenciesV1) => {
    void deps; return adapter;
  });
  const environment = { document, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer: {} as Compositor, documentEpoch: 0, contextGeneration: 1 };
  let admissionAvailable = true;
  useEditorStore.setState({ document });
  const ports: CreativePartnerCanvasDependenciesV1 = { readEnvironment: () => admissionAvailable ? environment : null,
    previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })), previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })),
    awaitDisplayedTransientFrame: vi.fn(async () => null), liveFrame: () => null, markDirty: vi.fn(),
    requestRegion: vi.fn(async () => null), previewRegion: vi.fn(), subscribeRuntimeInvalidation: () => () => undefined };
  const session = createCreativePartnerCanvasSessionV1(ports); sessions.push(session);

  /** Submits a request and waits for the exact draft the coordinator settles on. */
  const request = async (text: string) => {
    const view = session.client.getView();
    const result = session.client.dispatch(view.brief
      ? { type: 'steer', text, context: view.inputContext! } : { type: 'submit', text, context: view.inputContext });
    expect(result.code).toBe('accepted');
    await vi.waitFor(() => expect(session.client.getView().currentDraft).not.toBeNull());
    // A later correction may settle on a decision (a partial draft still lists the
    // clauses it did not serve); either settled state is a finished request here.
    await vi.waitFor(() => expect(['idle', 'awaiting-choice']).toContain(session.client.getView().execution));
    return session.client.getView().currentDraft!;
  };
  /** The public Use This Area gesture, at the controller boundary the panel drives. */
  const acceptArea = async (regionId: string) => {
    const view = session.client.getView();
    const region: CreativeAssignmentRegionV1 = { regionId, acceptanceId: `${regionId}-acceptance`, source,
      referenceBranchId: view.currentDraft!.branchId, referenceFrameId: view.displayedFrame!.frameId,
      width: 9, height: 5, mapping: 'identity-v1', maskGeneration: 1, maskDigest: MASK_DIGEST, provenance: 'drawn', polarity: 'edit-inside' };
    expect(session.client.dispatch({ type: 'accept-region', region, context: view.inputContext! }).code).toBe('accepted');
    return region;
  };
  /** The real public Keep gesture: one exact review, consumed once, advancing the anchor. */
  const keep = async () => {
    await vi.waitFor(() => expect(session.client.getView().publicationReview).not.toBeNull());
    const review = session.client.getView().publicationReview!;
    const outcome = await session.keep(review);
    expect(outcome.code).toBe('committed');
    await vi.waitFor(() => expect(session.client.getView().execution).toBe('idle'));
    return kept!;
  };
  return { session, adapter, document, environment, request, acceptArea, keep,
    frozen: () => frozen, setKeptCurrent: (value: boolean) => { keptCurrent = value; },
    setCaptureAvailable: (value: boolean) => { captureAvailable = value; },
    setFreezeOutcome: (value: 'frozen' | 'capacity') => { freezeOutcome = value; },
    setProtectionProof: (value: boolean) => { protectionProof = value; },
    setAdmissionAvailable: (value: boolean) => { admissionAvailable = value; } };
}

/** Reviewed area, local correction, then the Keep that creates the inspected reference. */
async function protectedReady(f: ReturnType<typeof fixture>) {
  expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
  await f.request('Make it brighter');
  const region = await f.acceptArea('face-region');
  // Use This Area alone makes the offer real: the reason is the missing Keep, not a missing area.
  expect(f.session.protection.getView().unavailable).toBe('no-kept-appearance');
  const local = await f.request('Make this area cooler');
  expect(local.graph.regions.map(item => item.regionId)).toEqual([region.regionId]);
  await f.keep();
  return { region, local };
}

describe('Creative Partner protected appearance on the product path', () => {
  it('offers nothing until an area is reviewed, then freezes against the kept appearance', async () => {
    const f = fixture();
    expect(f.session.protection.getView()).toMatchObject({ held: null, canProtect: false, unavailable: 'no-area' });
    const { local } = await protectedReady(f);
    expect(f.session.protection.getView()).toMatchObject({ held: null, canProtect: true, unavailable: null });
    expect(await f.session.protection.protect()).toBe(true);
    const view = f.session.protection.getView();
    // CP0 §3: the reference is the last-kept anchor, never the immutable admitted
    // source and never the draft that is merely displayed.
    expect(view.held).toMatchObject({ regionId: 'face-region', branchId: local.branchId, graphDigest: local.graphDigest });
    expect(view.held!.thumbnailUrl).toBe(`data:image/png;base64,appearance-${local.branchId}`);
    expect(f.adapter.freezeProtection).toHaveBeenCalledWith(expect.objectContaining({ committedBranchId: local.branchId }), expect.anything());
    expect(vi.mocked(f.adapter.freezeProtection).mock.calls[0]![0].frame).toBeUndefined();
  });

  it('returns one stable snapshot per settled state, so a subscriber cannot loop', async () => {
    const f = fixture();
    // `useSyncExternalStore` re-reads the getter on every render and treats a new
    // object as a new value; an unmemoised view re-renders the mounted control forever.
    expect(f.session.protection.getView()).toBe(f.session.protection.getView());
    await protectedReady(f);
    const beforeProtect = f.session.protection.getView();
    expect(f.session.protection.getView()).toBe(beforeProtect);
    expect(await f.session.protection.protect()).toBe(true);
    const afterProtect = f.session.protection.getView();
    expect(afterProtect).not.toBe(beforeProtect);
    expect(f.session.protection.getView()).toBe(afterProtect);
  });

  it('refuses to protect before a Keep, and says so without touching the reviewed area', async () => {
    const f = fixture();
    expect(await f.session.admitSource(f.document)).toEqual({ code: 'admitted' });
    await f.request('Make it brighter');
    await f.acceptArea('face-region');
    const local = await f.request('Make this area cooler');
    expect(f.session.protection.getView()).toMatchObject({ canProtect: false, unavailable: 'no-kept-appearance' });
    expect(await f.session.protection.protect()).toBe(false);
    // The offer exists from Use This Area onward, before any correction names the area.
    expect(f.session.protection.getView().unavailable).not.toBe('no-area');
    expect(f.adapter.freezeProtection).not.toHaveBeenCalled();
    expect(f.session.client.getView().currentDraft?.graph.regions.map(region => region.regionId)).toEqual(['face-region']);
    expect(f.session.client.getView().currentDraft?.graphDigest).toBe(local.graphDigest);
  });

  it('reports the honest capacity refusal and keeps every reviewed area and kept edit', async () => {
    const f = fixture();
    const { local } = await protectedReady(f);
    f.setFreezeOutcome('capacity');
    expect(await f.session.protection.protect()).toBe(false);
    expect(f.session.protection.getView()).toMatchObject({ held: null, failure: 'capacity' });
    expect(f.frozen()).toBeNull();
    expect(f.session.client.getView().currentDraft?.graph.regions.map(region => region.regionId)).toEqual(['face-region']);
    expect(f.session.client.getView().currentDraft?.graphDigest).toBe(local.graphDigest);
    // A refused freeze leaves the kept anchor exactly where it was.
    expect(f.adapter.readOnlyKeptGraph()?.draft.branchId).toBe(local.branchId);
  });

  it('carries the protection into every later correction and proves it before Keep', async () => {
    const f = fixture();
    await protectedReady(f);
    expect(await f.session.protection.protect()).toBe(true);
    const binding = f.session.protection.getView().held!;
    const view = f.session.client.getView();
    expect(f.session.client.dispatch({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext! }).code).toBe('accepted');
    const later = await f.request('Cool the sky');
    expect(later.graph.protection).toEqual({ regionId: binding.regionId, referenceBranchId: binding.branchId,
      referenceFrameId: binding.referenceFrameId, referenceGraphDigest: binding.graphDigest });
    // The earlier treatment's binding is still in the graph beside the protection.
    expect(later.graph.regions.map(region => region.regionId)).toEqual(['face-region']);
    await vi.waitFor(() => expect(f.session.client.getView().publicationReview).not.toBeNull());
  });

  it('never advances the reference without an explicit visual decision', async () => {
    const f = fixture();
    await protectedReady(f);
    expect(await f.session.protection.protect()).toBe(true);
    const first = f.session.protection.getView().held!;
    const view = f.session.client.getView();
    expect(f.session.client.dispatch({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext! }).code).toBe('accepted');
    const later = await f.request('Cool the sky');
    await f.keep();
    // A newer kept appearance exists; the held reference has NOT moved.
    expect(f.session.protection.getView().held).toEqual(first);
    expect(f.session.protection.getView().canUpdate).toBe(true);
    expect(await f.session.protection.proposeUpdate()).toBe(true);
    const offered = f.session.protection.getView();
    expect(offered.pending).toMatchObject({ branchId: later.branchId, referenceFrameId: null });
    expect(offered.held).toEqual(first);
    expect(f.adapter.freezeProtection).toHaveBeenCalledTimes(1);
    expect(offered.pending?.thumbnailUrl).not.toBe(first.thumbnailUrl);
    f.session.protection.cancelUpdate();
    expect(f.session.protection.getView()).toMatchObject({ pending: null, held: first });
    expect(await f.session.protection.proposeUpdate()).toBe(true);
    expect(await f.session.protection.acceptUpdate()).toBe(true);
    const updated = f.session.protection.getView();
    expect(updated.pending).toBeNull();
    expect(updated.held!.branchId).toBe(later.branchId);
    expect(updated.held!.referenceFrameId).not.toBe(first.referenceFrameId);
    expect(f.adapter.freezeProtection).toHaveBeenCalledTimes(2);
  });

  it('keeps the current reference when a proposed update cannot be frozen', async () => {
    const f = fixture();
    await protectedReady(f);
    expect(await f.session.protection.protect()).toBe(true);
    const first = f.session.protection.getView().held!;
    const view = f.session.client.getView();
    f.session.client.dispatch({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext! });
    const later = await f.request('Cool the sky');
    await f.keep();
    expect(await f.session.protection.proposeUpdate()).toBe(true);
    expect(f.session.protection.getView().pending?.branchId).toBe(later.branchId);
    f.setFreezeOutcome('capacity');
    expect(await f.session.protection.acceptUpdate()).toBe(false);
    expect(f.session.protection.getView().held).toEqual(first);
    expect(f.session.protection.getView().failure).toBe('capacity');
  });

  it('refuses to adopt an appearance that was never shown', async () => {
    const f = fixture();
    await protectedReady(f);
    expect(await f.session.protection.protect()).toBe(true);
    const first = f.session.protection.getView().held!;
    const view = f.session.client.getView();
    f.session.client.dispatch({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext! });
    await f.request('Cool the sky');
    await f.keep();
    // A newer kept appearance exists and Update is offered, but nothing was shown yet.
    expect(f.session.protection.getView().canUpdate).toBe(true);
    expect(f.session.protection.getView().pending).toBeNull();
    expect(await f.session.protection.acceptUpdate()).toBe(false);
    expect(f.session.protection.getView().held).toEqual(first);
    expect(vi.mocked(f.adapter.freezeProtection)).toHaveBeenCalledTimes(1);
  });

  it('never offers Keep for a protected draft whose protection was not proven', async () => {
    const f = fixture();
    await protectedReady(f);
    expect(await f.session.protection.protect()).toBe(true);
    const first = f.session.protection.getView().held!;
    f.setProtectionProof(false);
    const view = f.session.client.getView();
    f.session.client.dispatch({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext! });
    await f.request('Cool the sky');
    // The protected graph really was rendered — the private host prepared it with
    // its binding — and it is still refused, with no review and no Keep.
    const calls = vi.mocked(f.adapter.native.prepare).mock.calls;
    const prepared = calls[calls.length - 1]?.[1];
    expect(prepared?.graph.protection).toEqual({ regionId: 'face-region', referenceBranchId: first.branchId,
      referenceFrameId: first.referenceFrameId, referenceGraphDigest: first.graphDigest });
    expect(f.session.client.getView().refusal).toBe('proof-unavailable');
    expect(f.session.client.getView().publicationReview).toBeNull();
    expect(f.session.client.getView().actions.keep).toEqual({ enabled: false, reason: 'proof-unavailable' });
    // Nothing was published: the commit anchor is still the appearance that was kept.
    expect(f.adapter.readOnlyKeptGraph()?.draft.branchId).toBe(first.branchId);
  });

  it('releases the protection only when asked, and then stops constraining later work', async () => {
    const f = fixture();
    await protectedReady(f);
    expect(await f.session.protection.protect()).toBe(true);
    expect(f.frozen()).not.toBeNull();
    expect(f.session.protection.release()).toBe(true);
    expect(f.session.protection.getView().held).toBeNull();
    expect(f.frozen()).toBeNull();
    const view = f.session.client.getView();
    f.session.client.dispatch({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext! });
    const later = await f.request('Cool the sky');
    expect(later.graph.protection).toBeNull();
  });

  it('drops the frozen reference when the photo underneath it changes', async () => {
    const f = fixture();
    await protectedReady(f);
    expect(await f.session.protection.protect()).toBe(true);
    f.setAdmissionAvailable(false);
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    await vi.waitFor(() => expect(f.session.protection.getView().held).toBeNull());
    expect(f.adapter.releaseProtection).toHaveBeenCalled();
    expect(f.session.protection.getView()).toMatchObject({ held: null, pending: null });
  });

  it('reports the reference as unavailable rather than guessing when the anchor capture fails', async () => {
    const f = fixture();
    await protectedReady(f);
    f.setCaptureAvailable(false);
    expect(await f.session.protection.protect()).toBe(false);
    expect(f.session.protection.getView()).toMatchObject({ held: null, failure: 'proof-unavailable' });
    expect(f.adapter.freezeProtection).not.toHaveBeenCalled();
  });
});
