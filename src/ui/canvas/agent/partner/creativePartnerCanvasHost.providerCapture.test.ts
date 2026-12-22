import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentFrameV1, CreativeAssignmentPublicationReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerProviderRequestV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import type { CreativePartnerCandidateAdapterV1, CreativePartnerCandidateAdapterDependenciesV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { waitForState } from '@/test/waitForState';
import { createCreativePartnerCanvasSessionV1, type CreativePartnerCanvasDependenciesV1 } from './creativePartnerCanvasHost';
import type { CreativePartnerCanvasSessionV1 } from './creativePartnerCanvasTypes';

/**
 * The mounted model route, driven through the real canvas host and the real provider
 * composition with only the native adapter and the wire transport replaced. The two
 * things proven here are seams no isolated port test reaches: which native frame the
 * host hands to a `derived` capture, and what a *missing* semantic review does to
 * partial publication.
 */
const mocked = vi.hoisted(() => ({ create: vi.fn(), turn: vi.fn() }));
vi.mock('@/ui/canvas/agent/creativePartnerCandidateAdapter', () => ({ createCreativePartnerCandidateAdapterV1: mocked.create }));
vi.mock('@/lib/automation/provider/creativePartnerBrowserTurn', () => ({ runCreativePartnerBrowserTurnV1: mocked.turn }));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async original => ({
  ...await original<typeof import('@/lib/automation/provider/agentBrowserProviderTurn')>(), agentBrowserProviderTurnAvailable: () => true,
}));

const sessions: CreativePartnerCanvasSessionV1[] = [];
afterEach(() => { for (const session of sessions.splice(0)) session.dispose(); vi.clearAllMocks(); });

type Turn = Parameters<typeof import('@/lib/automation/provider/creativePartnerBrowserTurn').runCreativePartnerBrowserTurnV1>[0];

async function fixture(answers: (request: CreativePartnerProviderRequestV1) => unknown, extra?: Readonly<{
  /** Runs inside the dispatched turn, after the request is charged: a stage still in flight. */
  before?: (request: CreativePartnerProviderRequestV1) => Promise<void>;
  /** Refuses the immutable before/after reference, so a review costs no request to be unavailable. */
  refuseReference?: boolean;
  beforeReference?: () => Promise<void>;
}>) {
  const before = extra?.before;
  const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([130, 120, 110, 255]) });
  const digest = await sha256Bytes(png);
  const dataUrl = 'data:image/png;base64,' + btoa(String.fromCharCode(...png));
  const document = createBlankDocument(9, 5);
  const source = { ...creativeAssignmentSourceFixtureV1(), documentId: document.id, revision: document.revision };
  let candidateDeps: CreativePartnerCandidateAdapterDependenciesV1 | null = null;
  let frame: CreativeAssignmentFrameV1 | null = null;
  let frameSerial = 0, captureSerial = 0;
  const retained = new Map<string, { attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1 }>();
  /**
   * The settled native products this stand-in still displays, keyed by branch. The real adapter
   * holds exactly one live candidate per branch and answers `isFrameCurrent` only for the frame
   * whose preview lease, displayed frame and resources are still installed.
   */
  const displayed = new Map<string, CreativeAssignmentFrameV1>();
  const rendered = (attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1) => {
    // Key order is the real native adapter's, not canonical order: a frame that only compares equal
    // to its own sorted projection would hide the very mismatch this file guards.
    frame = Object.freeze({ frameId: `native-frame-${++frameSerial}`, branchId: draft.branchId, graphDigest: draft.graphDigest,
      attempt, renderGeneration: frameSerial, quality: 'exact' as const });
    // The real adapter shows one candidate at a time: showing this one clears the previous lease.
    displayed.clear(); displayed.set(draft.branchId, frame);
    return { code: 'draft-ready' as const, draft, frame, evidence: [{ evidenceId: `native-proof-${frameSerial}`, binding: {
      attempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: frame.frameId, renderGeneration: frameSerial, quality: 'exact' as const,
      contextManifestDigest: candidateDeps?.capturePublicationContext?.(attempt, draft)?.manifestDigest ?? null,
    }, clauseIds: [], channel: 'mechanical' as const, kind: 'whole-photo-exact' as const, status: 'proven' as const, proofDigest: 'd'.repeat(64), reason: null }] };
  };
  const adapter: CreativePartnerCandidateAdapterV1 = {
    inspectAcceptedRegion: vi.fn<CreativePartnerCandidateAdapterV1['inspectAcceptedRegion']>(() => ({ code: 'refused', reason: 'stale-region' })),
    readOnlyKeptGraph: () => null,
    prepareManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    acceptManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    admitDraftGraph: vi.fn<CreativePartnerCandidateAdapterV1['admitDraftGraph']>(async () => ({ code: 'admitted', capability: 'admitted', protection: 'compatible' })),
    // The exact identities a review binds to: the immutable source for `reference`, the requested
    // native frame's own branch and frame for `derived`. A wrong frame here is a wrong before/after.
    captureProviderImage: vi.fn<CreativePartnerCandidateAdapterV1['captureProviderImage']>(async input => {
      const partId = `cp-image-${++captureSerial}`;
      if (input.role === 'derived' && !input.frame) return { code: 'refused', reason: 'invalid-input' };
      if (input.role === 'reference') await extra?.beforeReference?.();
      if (input.role === 'reference' && extra?.refuseReference) return { code: 'refused', reason: 'proof-unavailable' };
      return { code: 'captured', capture: { partId, dataUrl }, isCurrent: () => true,
        part: { partId, role: input.role, source: { ...source }, digest, width: 1, height: 1, bytes: png.length,
          branchId: input.role === 'derived' ? input.frame!.branchId : input.role === 'reference' ? 'cp-source-branch' : null,
          frameId: input.role === 'derived' ? input.frame!.frameId : input.role === 'reference' ? 'cp-source-frame' : null } };
    }),
    captureComparison: vi.fn<CreativePartnerCandidateAdapterV1['captureComparison']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    getSource: () => source, isFrameCurrent: candidate => displayed.get(candidate.branchId) === candidate,
    maskHidesPhoto: false, getSubjectBackgroundCapability: () => undefined,
    adoptLocalSubjectBackground: vi.fn<CreativePartnerCandidateAdapterV1['adoptLocalSubjectBackground']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    adoptRegion: vi.fn<CreativePartnerCandidateAdapterV1['adoptRegion']>(async () => ({ code: 'refused', reason: 'unsupported' })), releaseRegion: vi.fn(),
    freezeProtection: vi.fn<CreativePartnerCandidateAdapterV1['freezeProtection']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    releaseProtection: vi.fn<CreativePartnerCandidateAdapterV1['releaseProtection']>(() => false),
    native: {
      // The real adapter registers `abort` on the render signal and, on that abort, clears the
      // candidate's preview lease and deletes it. Modelling that here is what makes a torn-down
      // draft observable: an abort must come from supersession, Dismiss or disposal, never from
      // Stop or from cancelling a sharing review.
      prepare: vi.fn<CreativePartnerCandidateAdapterV1['native']['prepare']>(async (attempt, draft, signal) => {
        retained.set(draft.branchId, { attempt, draft });
        const result = rendered(attempt, draft);
        signal.addEventListener('abort', () => {
          retained.delete(draft.branchId);
          if (displayed.get(draft.branchId) === result.frame) displayed.delete(draft.branchId);
        }, { once: true });
        return result;
      }),
      show: vi.fn<CreativePartnerCandidateAdapterV1['native']['show']>(async (attempt, branchId) => {
        const held = retained.get(branchId);
        return held?.attempt === attempt ? rendered(attempt, held.draft) : { code: 'refused', reason: 'stale-attempt' };
      }),
      dismissPreview: vi.fn(),
      // The runtime's explicit release: the real adapter drops every candidate prepared for this
      // attempt, with its preview lease and installed resources.
      release: vi.fn<CreativePartnerCandidateAdapterV1['native']['release']>(attempt => {
        for (const [branchId, item] of retained) if (item.attempt === attempt) { retained.delete(branchId); displayed.delete(branchId); }
      }),
      isCurrent: () => true,
    },
    preparePublicationReview: vi.fn<CreativePartnerCandidateAdapterV1['preparePublicationReview']>((attempt, branchId) => {
      if (!frame || attempt !== frame.attempt) return { code: 'refused', reason: 'stale-attempt' };
      return { reviewId: `native-review-${frameSerial}`, source, branchId, graphDigest: frame.graphDigest, finalFrameId: frame.frameId,
        proofDigests: ['d'.repeat(64)], destination: 'active-document', count: 1 } satisfies CreativeAssignmentPublicationReviewV1;
    }),
    keep: vi.fn<CreativePartnerCandidateAdapterV1['keep']>(async review => ({ code: 'refused', reason: 'publication-refused', reviewId: review.reviewId })),
    dismissPreview: vi.fn(() => { displayed.clear(); return true; }), recoveryRequired: () => false, dispose: vi.fn(),
    sourceIsCurrent: () => true, audition: vi.fn<CreativePartnerCandidateAdapterV1['audition']>(() => ({ code: 'refused', reason: 'unsupported' })),
  };
  mocked.create.mockImplementation(async (deps: CreativePartnerCandidateAdapterDependenciesV1) => { candidateDeps = deps; return adapter; });

  // A stand-in for the admitted browser transport that keeps the real accounting: reserve, charge
  // at dispatch, settle once. Nothing is refunded and no request is retried.
  const requests: CreativePartnerProviderRequestV1[] = [];
  mocked.turn.mockImplementation(async (input: Turn) => {
    const { request, payloadDigest } = input.prepared;
    requests.push(request);
    const lease = input.coverage.reserve(request, payloadDigest);
    if (!lease) return { code: 'refused' as const, reason: 'permission-required' as const };
    if (!input.coverage.beginDispatch(lease)) return { code: 'refused' as const, reason: 'permission-required' as const };
    if (before) await before(request);
    const reply = answers(request);
    input.coverage.settle(lease, reply === null ? 'provider-unavailable' : 'response-received');
    return reply === null ? { code: 'refused' as const, reason: 'provider-unavailable' as const }
      : { code: 'response' as const, request, payloadDigest, reply };
  });

  const environment = { document, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer: {} as Compositor, documentEpoch: 0, contextGeneration: 1 };
  useEditorStore.setState({ document });
  const ports: CreativePartnerCanvasDependenciesV1 = { readEnvironment: () => environment,
    previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })), previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })), awaitDisplayedTransientFrame: vi.fn(async () => null),
    liveFrame: () => null, markDirty: vi.fn(), requestRegion: vi.fn(async () => null), previewRegion: vi.fn(), subscribeRuntimeInvalidation: () => () => undefined };
  const session = createCreativePartnerCanvasSessionV1(ports); sessions.push(session);
  expect(await session.admitSource(document)).toEqual({ code: 'admitted' });
  session.provider.setRoute('model');
  expect(session.provider.getView().route).toBe('model');

  const submit = async (text: string) => {
    expect(session.client.dispatch({ type: 'submit', text, context: session.client.getView().inputContext }).code).toBe('accepted');
  };
  const approveSharing = async (expectedRequests = 0) => {
    await waitForState(() => expect(session.provider.getView().review).not.toBeNull());
    expect(requests).toHaveLength(expectedRequests);
    expect(session.provider.approve(session.provider.getView().review!.reviewId)).toBe(true);
  };
  const purposes = () => requests.map(request => request.purpose).join(',');
  const settled = async (value: string) => {
    await waitForState(() => expect(purposes()).toBe(value));
    await waitForState(() => expect(session.client.getView().execution).toBe('idle'));
  };
  return { session, adapter, document, requests, submit, approveSharing, purposes, settled,
    // The public Cancel gesture on the sharing review: `CreativePartnerWorkspaceHost` cancels the
    // provider review and stops the assignment in one handler.
    cancelSharingReview() {
      session.provider.cancel();
      expect(session.client.dispatch({ type: 'stop' }).code).toBe('accepted');
    },
    isDisplayed: (branchId: string) => displayed.has(branchId),
    allowance: () => session.client.getView().allowance };
}

const proposal = (request: CreativePartnerProviderRequestV1) => ({ version: 'creative-partner-proposal-v1', requestId: request.requestId,
  candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: 180, tintPermille: 0 }] }] });
const review = (request: CreativePartnerProviderRequestV1, verdict: 'supports' | 'uncertain' = 'supports') => ({
  version: 'creative-partner-semantic-review-v1', requestId: request.requestId,
  judgments: request.clauses.map(clause => ({ clauseId: clause.clauseId, verdict, inspectedPartIds: request.images.map(part => part.partId),
    observation: verdict === 'supports' ? 'The photograph reads warmer than the original without a colour cast.'
      : 'The photograph is warmer, but the shift may be stronger than the words asked for.' })) });

describe('mounted model route capture and evidence seams', () => {
  beforeEach(() => { useEditorStore.setState({ document: createBlankDocument(9, 5) }); });

  it('captures the live native frame of the current draft when a later request carries no explicit frame', async () => {
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request));
    await f.submit('Make it warmer');
    await f.approveSharing();
    await waitForState(() => expect(f.requests.map(request => request.purpose)).toEqual(['proposal', 'review']));
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    const draft = f.session.client.getView().currentDraft;
    expect(draft).not.toBeNull();

    // A correction reuses the same reviewed words, so the same coverage still holds. Its request
    // carries the current draft as the `derived` image and names no frame of its own: the host has
    // to resolve the live native frame it already registered for that branch.
    await f.submit('Make it warmer');
    await waitForState(() => expect(f.requests.map(request => request.purpose)).toEqual(['proposal', 'review', 'proposal', 'review']));
    const correction = f.requests[2]!;
    expect(correction.images.map(part => part.role)).toEqual(['derived']);
    expect(correction.images[0]!.branchId).toBe(draft!.branchId);
    expect(correction.images[0]!.frameId).not.toBeNull();
  });

  it('spends exactly four requests, two model renders and one revision on the bounded loop', async () => {
    let reviews = 0;
    const f = await fixture(request => request.purpose === 'review'
      ? review(request, ++reviews === 1 ? 'uncertain' : 'supports')
      : { version: 'creative-partner-proposal-v1', requestId: request.requestId,
        candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: request.purpose === 'revision' ? 100 : 180, tintPermille: 0 }] }] });
    await f.submit('Make it warmer');
    await f.approveSharing();
    await waitForState(() => expect(f.requests.map(request => request.purpose)).toEqual(['proposal', 'review', 'revision', 'review']));
    await waitForState(() => expect(f.session.client.getView().execution).toBe('idle'));
    // One uncertain clause buys exactly one evidence-driven revision, and every request that
    // crossed the transport stays spent: the limits are a ledger, not a retry budget.
    expect(new Set(f.requests.map(request => request.requestId)).size).toBe(4);
    expect(f.allowance()).toMatchObject({ requestsSpent: 4, modelAttemptsSpent: 2, automaticRevisionsSpent: 1,
      requestsLimit: 6, modelAttemptsLimit: 3, automaticRevisionsLimit: 1 });
    expect(f.requests[3]!.images.map(part => part.role)).toEqual(['reference', 'derived']);
  });

  it('refuses partial publication of a semantic-advisory clause whose review never arrived', async () => {
    const f = await fixture(request => request.purpose === 'review' ? null : proposal(request));
    await f.submit('Make it warmer');
    await f.approveSharing();
    await waitForState(() => expect(f.session.client.getView().decision?.kind).toBe('partial'));
    const view = f.session.client.getView();
    // The clause is executable and the native proof is complete, so nothing mechanical is missing.
    expect(view.brief?.clauses.map(clause => clause.acceptanceMethod)).toEqual(['semantic-advisory']);
    expect(view.brief?.clauses.map(clause => clause.support)).toEqual(['executable']);
    expect(view.currentDraft).not.toBeNull();
    // A missing review is unevaluated, never a pass: the subset Keep would publish is not proven,
    // so no publication review is prepared and Keep stays unavailable with a stated reason.
    expect(view.brief?.clauses.every(clause => ['mechanically-verified', 'visually-supported', 'human-confirmed'].includes(clause.assessment))).toBe(false);
    expect(view.publicationReview).toBeNull();
    expect(view.actions.keep.enabled).toBe(false);
    expect(f.adapter.preparePublicationReview).not.toHaveBeenCalled();
    expect(f.adapter.keep).not.toHaveBeenCalled();
    // The unanswered request is still spent.
    expect(f.allowance().requestsSpent).toBeGreaterThanOrEqual(2);
  });

  /**
   * CP0 §5 and §7. Stop aborts cancellable work and revokes the live execution handles, but the
   * settled, displayed, unkept draft is the last settled view and stays. Nothing was cut short, so
   * there is nothing to Continue: the next words are reviewed again — spent counters intact — and
   * the correction is prepared from that retained draft, so its request carries the draft's own
   * native frame as the `derived` image instead of refusing `stale-frame` with nothing to share.
   */
  it('retains the settled draft through Stop, so the next words prepare the correction from it', async () => {
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request));
    await f.submit('Make it warmer');
    await f.approveSharing();
    await f.settled('proposal,review');
    const draft = f.session.client.getView().currentDraft;
    expect(draft).not.toBeNull();
    const spent = f.allowance().requestsSpent;

    expect(f.session.client.dispatch({ type: 'stop' }).code).toBe('accepted');
    expect(f.session.client.getView()).toMatchObject({ execution: 'idle', refusal: null });
    // Stop is not Undo and not Dismiss: the checked draft is still displayed and still the view's.
    expect(f.isDisplayed(draft!.branchId)).toBe(true);
    expect(f.session.client.getView().currentDraft).toEqual(draft);
    expect(f.session.client.getView().displayedFrame?.branchId).toBe(draft!.branchId);
    // Nothing was refunded and no successor ran while stopped.
    expect(f.allowance().requestsSpent).toBe(spent);
    expect(f.purposes()).toBe('proposal,review');

    expect(f.session.client.dispatch({ type: 'continue' }).code).toBe('refused');
    await f.submit('Make it warmer');
    await f.approveSharing(2);
    await f.settled('proposal,review,proposal,review');
    const correction = f.requests[2]!;
    expect(correction.images.map(part => part.role)).toEqual(['derived']);
    expect(correction.images[0]!.branchId).toBe(draft!.branchId);
    // The approval revalidated the same agreement rather than minting a new one.
    expect(f.allowance()).toMatchObject({ requestsSpent: 4, allowanceId: f.session.client.getView().allowance.allowanceId });
    expect(new Set(f.requests.map(request => request.requestId)).size).toBe(4);
  });

  /**
   * CP0 §5, R78. Cancelling a revised sharing review cancels that preparation and stops the
   * assignment; it does not delete the draft the review was about. Continue re-raises the same
   * revised review, and Send then dispatches exactly one proposal — the correction's own wording,
   * the retained draft's frame — against the counters that were already spent.
   */
  it('dispatches once when a cancelled revised sharing review is continued and sent', async () => {
    const f = await fixture(request => request.purpose === 'review' ? review(request)
      : { version: 'creative-partner-proposal-v1', requestId: request.requestId,
        candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: request.text === 'Make it warmer' ? 180 : 100, tintPermille: 0 }] }] });
    await f.submit('Make it warmer');
    await f.approveSharing();
    await f.settled('proposal,review');
    const draft = f.session.client.getView().currentDraft;
    expect(draft).not.toBeNull();

    // New words are new selected material, so a revised review is raised before anything is sent.
    await f.submit('Make it a little less warm');
    await waitForState(() => expect(f.session.provider.getView().review).not.toBeNull());
    expect(f.purposes()).toBe('proposal,review');

    f.cancelSharingReview();
    await waitForState(() => expect(f.session.client.getView().execution).toBe('stopped'));
    expect(f.session.provider.getView().review).toBeNull();
    expect(f.purposes()).toBe('proposal,review');
    expect(f.isDisplayed(draft!.branchId)).toBe(true);

    expect(f.session.client.dispatch({ type: 'continue' }).code).toBe('accepted');
    await waitForState(() => expect(f.session.provider.getView().review).not.toBeNull());
    expect(f.purposes()).toBe('proposal,review');
    await f.approveSharing(2);
    await f.settled('proposal,review,proposal,review');
    const correction = f.requests[2]!;
    expect(correction.text).toBe('Make it a little less warm');
    expect(correction.images.map(part => part.role)).toEqual(['derived']);
    expect(correction.images[0]!.branchId).toBe(draft!.branchId);
    // Exactly one dispatch per approval, and the revised review renewed nothing.
    expect(new Set(f.requests.map(request => request.requestId)).size).toBe(4);
    expect(f.allowance()).toMatchObject({ requestsSpent: 4, requestsLimit: 6 });
  });

  /**
   * The same CP0 §5 truth on the other Stop path: Stop lands while the settled draft is still
   * being checked, so it aborts the assignment's own stage signal as well as revoking the
   * allowance. The checking request settles as stopped and the draft it was about stays displayed
   * and correctable; Dismiss Draft, not Stop, is what puts the live photo back.
   */
  it('keeps the settled draft displayed when Stop lands while that draft is still being checked', async () => {
    let open!: () => void;
    const checking = new Promise<void>(resolve => { open = resolve; });
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request),
      { before: async request => { if (request.purpose === 'review') await checking; } });
    await f.submit('Make it warmer');
    await f.approveSharing();
    await waitForState(() => expect(f.purposes()).toBe('proposal,review'));
    await waitForState(() => expect(f.session.client.getView().currentDraft).not.toBeNull());
    const draft = f.session.client.getView().currentDraft!;
    expect(f.isDisplayed(draft.branchId)).toBe(true);

    expect(f.session.client.dispatch({ type: 'stop' }).code).toBe('accepted');
    open();
    await waitForState(() => expect(f.session.client.getView().execution).toBe('stopped'));
    expect(f.session.client.getView().currentDraft).toEqual(draft);
    expect(f.isDisplayed(draft.branchId)).toBe(true);
    // The checking request that was in flight is spent, not refunded and not retried.
    expect(f.allowance().requestsSpent).toBe(2);
    expect(f.purposes()).toBe('proposal,review');

    // Continue works from exactly that draft, so a correction has an image to share.
    expect(f.session.client.dispatch({ type: 'continue' }).code).toBe('accepted');
    await f.submit('Make it warmer');
    await f.settled('proposal,review,proposal,review');
    expect(f.requests[2]!.images.map(part => part.role)).toEqual(['derived']);
    expect(f.requests[2]!.images[0]!.branchId).toBe(draft.branchId);

    // And the product is retained, not immortal: Dismiss Draft restores the live view.
    const current = f.session.client.getView().currentDraft!;
    expect(f.isDisplayed(current.branchId)).toBe(true);
    expect(f.session.client.dispatch({ type: 'dismiss-preview' }).code).toBe('accepted');
    expect(f.isDisplayed(current.branchId)).toBe(false);
  });
  /**
   * CP0 §7 and R76. A proposal costs a request *and* one of the three model draft attempts, and the
   * request ceiling can be the looser of the two: three requests are still available here when the
   * attempts run out. Preflighting requests alone raised a sharing review for a correction whose
   * render could never be funded — approving it spent a request and the render then refused
   * `allowance-exhausted` anyway. The ceiling is named before any review instead.
   */
  it('refuses a correction the attempt ceiling cannot fund, naming the allowance and raising no review', async () => {
    // The before/after reference cannot be captured, so each review is unavailable without ever
    // reaching the wire. That leaves requests plentiful while the draft attempts are spent.
    let releaseReference!: () => void;
    let referenceGate = Promise.resolve();
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request), {
      refuseReference: true, beforeReference: () => referenceGate,
    });
    const words = ['Make it warmer', 'Make it a little less warm', 'Warmer again'];
    for (const [index, text] of words.entries()) {
      referenceGate = new Promise<void>(resolve => { releaseReference = resolve; });
      await f.submit(text);
      await f.approveSharing(index);
      await waitForState(() => expect(f.allowance()).toMatchObject({ requestsSpent: index + 1, modelAttemptsSpent: index + 1 }));
      // The attempt is charged while the draft still renders; the held reference then keeps it at 'evaluating'.
      await waitForState(() => expect(f.session.client.getView().execution).toBe('evaluating'));
      releaseReference();
      // Charging an attempt precedes reference capture and evaluation; only the terminal decision permits the next submit.
      await waitForState(() => expect(f.session.client.getView().execution).toBe('awaiting-choice'));
      expect(f.session.client.getView().decision?.kind).toBe('partial');
    }
    expect(f.purposes()).toBe('proposal,proposal,proposal');
    expect(f.allowance()).toMatchObject({ requestsSpent: 3, requestsLimit: 6, modelAttemptsSpent: 3, modelAttemptsLimit: 3 });

    // Three of six requests remain, so the request ceiling on its own would admit this correction
    // and offer a sharing review for it.
    await f.submit('Cooler now');
    await waitForState(() => expect(f.session.client.getView().refusal).toBe('allowance-exhausted'));
    expect(f.session.provider.getView().review).toBeNull();
    expect(f.purposes()).toBe('proposal,proposal,proposal');
    expect(f.allowance()).toMatchObject({ requestsSpent: 3, modelAttemptsSpent: 3 });
    // Asking again neither refunds it nor offers the review a second time.
    await f.submit('Cooler now');
    await waitForState(() => expect(f.session.client.getView().refusal).toBe('allowance-exhausted'));
    expect(f.session.provider.getView().review).toBeNull();
    expect(f.allowance()).toMatchObject({ requestsSpent: 3, modelAttemptsSpent: 3 });
  });

  /**
   * A new request after Stop takes the same permission step as any request. Stop revoked the agreement, so even the
   * words it had covered are reviewed again; nothing is sent first, and what was spent stays spent.
   */
  it.each(['Make it cooler', 'Make it warmer'])('asks again before sending "%s" after Stop, and carries the spending over', async words => {
    let open!: () => void;
    const answering = new Promise<void>(resolve => { open = resolve; });
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request),
      { before: async () => { if (f.requests.length === 1) await answering; } });
    await f.submit('Make it warmer');
    await f.approveSharing();
    await waitForState(() => expect(f.requests).toHaveLength(1));
    const { allowanceId } = f.allowance();
    expect(f.session.client.dispatch({ type: 'stop' }).code).toBe('accepted');
    await waitForState(() => expect(f.session.client.getView().execution).toBe('stopped'));
    expect(f.allowance()).toMatchObject({ status: 'revoked', requestsSpent: 1 });

    await f.submit(words);
    await waitForState(() => expect(f.session.client.getView().decision?.kind).toBe('permission'));
    // The stopped request's answer arrives now: it draws nothing.
    open();
    await waitForState(() => expect(f.session.provider.getView().review).not.toBeNull());
    expect(f.session.client.getView().currentDraft).toBeNull();
    // Continue is not an approval, whether the review is still being prepared or is on screen.
    expect(f.session.client.dispatch({ type: 'continue' })).toEqual({ code: 'refused', reason: 'permission-required' });
    expect(f.allowance()).toMatchObject({ allowanceId, status: 'revoked', requestsSpent: 1 });
    expect(f.purposes()).toBe('proposal');

    await f.approveSharing(1);
    await f.settled('proposal,proposal,review');
    expect(f.requests.slice(1).map(request => request.text)).toEqual([words, words]);
    expect(f.allowance()).toMatchObject({ allowanceId, status: 'current', requestsSpent: 3, requestsLimit: 6, modelAttemptsSpent: 1 });
    expect(f.adapter.native.prepare).toHaveBeenCalledTimes(1);
  });

  it('never restores the revoked agreement while the new review is still being prepared', async () => {
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request));
    await f.submit('Make it warmer');
    await f.approveSharing();
    await f.settled('proposal,review');
    f.session.client.dispatch({ type: 'stop' });
    const tried: unknown[] = [];
    const unsubscribe = f.session.client.subscribe(() => {
      if (f.session.client.getView().decision?.kind === 'permission' && tried.length === 0) tried.push(f.session.client.dispatch({ type: 'continue' }));
    });
    await f.submit('Make it warmer');
    await waitForState(() => expect(f.session.provider.getView().review).not.toBeNull());
    unsubscribe();
    expect(tried).toEqual([{ code: 'refused', reason: 'permission-required' }]);
    expect(f.purposes()).toBe('proposal,review');
  });

  it('names a used-up allowance after Stop instead of raising a review it cannot fund', async () => {
    const f = await fixture(request => request.purpose === 'review' ? review(request)
      : { version: 'creative-partner-proposal-v1', requestId: request.requestId,
        candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: request.text === 'Make it warmer' ? 180 : 100, tintPermille: 0 }] }] });
    await f.submit('Make it warmer');
    await f.approveSharing();
    await f.settled('proposal,review');
    await f.submit('Make it a little less warm');
    await f.approveSharing(2);
    await f.settled('proposal,review,proposal,review');
    f.session.client.dispatch({ type: 'stop' });
    await f.submit('Make it cooler');
    await waitForState(() => expect(f.session.client.getView().refusal).toBe('allowance-exhausted'));
    expect(f.session.provider.getView().review).toBeNull();
    expect(f.requests).toHaveLength(4);
    expect(f.allowance().requestsSpent).toBe(4);
  });

  it('offers Keep again by itself when Stop had nothing to interrupt', async () => {
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request));
    await f.submit('Make it warmer');
    await f.approveSharing();
    await f.settled('proposal,review');
    await waitForState(() => expect(f.session.client.getView().actions.keep.enabled).toBe(true));
    f.session.client.dispatch({ type: 'stop' });
    await waitForState(() => expect(f.session.client.getView().actions.keep.enabled).toBe(true));
  });

  /** Continue restores a permission only for the request it was given to. A declined review was never given one. */
  it.each(['Make it warmer', 'Make it cooler'])('raises the review again when "%s" was declined after Stop, and sends nothing', async words => {
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request));
    await f.submit('Make it warmer');
    await f.approveSharing();
    await f.settled('proposal,review');
    f.session.client.dispatch({ type: 'stop' });
    await f.submit(words);
    for (let declined = 0; declined < 2; declined++) {
      await waitForState(() => expect(f.session.provider.getView().review).not.toBeNull());
      f.cancelSharingReview();
      await waitForState(() => expect(f.session.client.getView().execution).toBe('stopped'));
      expect(f.session.client.dispatch({ type: 'continue' })).toEqual({ code: 'accepted' });
    }
    await waitForState(() => expect(f.session.provider.getView().review?.scope.selectedText).toContain(words));
    expect(f.purposes()).toBe('proposal,review');
    expect(f.allowance()).toMatchObject({ status: 'revoked', requestsSpent: 2, modelAttemptsSpent: 1 });
    await f.approveSharing(2);
    await f.settled('proposal,review,proposal,review');
    expect(f.allowance()).toMatchObject({ status: 'current', requestsSpent: 4 });
  });

  it.each([['gemini', false], ['openai', true]] as const)('after a switch of provider ending at %s, Continue restores the permission: %s', async (last, restores) => {
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request),
      { before: async () => { if (f.requests.length === 1) await new Promise(() => undefined); } });
    await f.submit('Make it warmer');
    await f.approveSharing();
    await waitForState(() => expect(f.requests).toHaveLength(1));
    f.session.client.dispatch({ type: 'stop' });
    await waitForState(() => expect(f.session.client.getView().execution).toBe('stopped'));
    f.session.provider.setProvider('gemini');
    f.session.provider.setProvider(last);
    expect(f.session.client.dispatch({ type: 'continue' })).toEqual({ code: 'accepted' });
    if (restores) { await f.settled('proposal,proposal,review'); return; }
    await waitForState(() => expect(f.session.provider.getView().review?.scope.provider).toBe('gemini'));
    expect(f.purposes()).toBe('proposal');
    expect(f.allowance()).toMatchObject({ status: 'revoked', requestsSpent: 1 });
  });

  it('withdraws the permission when the provider is switched, and switching back does not return it', async () => {
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request));
    await f.submit('Make it warmer');
    await f.approveSharing();
    await f.settled('proposal,review');
    f.session.provider.setProvider('gemini');
    f.session.provider.setProvider('openai');
    expect(f.allowance()).toMatchObject({ status: 'revoked', requestsSpent: 2 });
    await f.submit('Make it warmer');
    await waitForState(() => expect(f.session.provider.getView().review).not.toBeNull());
    expect(f.purposes()).toBe('proposal,review');
  });

  it('keeps a paid draft on the photo when Stop cut its check short and a question follows', async () => {
    const f = await fixture(request => request.purpose === 'review' ? review(request) : proposal(request),
      { before: async request => { if (request.purpose === 'review') await new Promise(() => undefined); } });
    await f.submit('Make it warmer');
    await f.approveSharing();
    await waitForState(() => expect(f.purposes()).toBe('proposal,review'));
    const draft = f.session.client.getView().currentDraft!;
    f.session.client.dispatch({ type: 'stop' });
    await waitForState(() => expect(f.session.client.getView().execution).toBe('stopped'));
    await f.submit('Make it a little less warm');
    await waitForState(() => expect(f.session.provider.getView().review).not.toBeNull());
    expect(f.session.client.getView().currentDraft).toEqual(draft);
    expect(f.isDisplayed(draft.branchId)).toBe(true);
    expect(f.session.provider.getView().review?.images.map(image => image.role)).toEqual(['original']);
    expect(f.purposes()).toBe('proposal,review');
  });
});
