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

async function fixture(answers: (request: CreativePartnerProviderRequestV1) => unknown) {
  const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([130, 120, 110, 255]) });
  const digest = await sha256Bytes(png);
  const dataUrl = 'data:image/png;base64,' + btoa(String.fromCharCode(...png));
  const document = createBlankDocument(9, 5);
  const source = { ...creativeAssignmentSourceFixtureV1(), documentId: document.id, revision: document.revision };
  let candidateDeps: CreativePartnerCandidateAdapterDependenciesV1 | null = null;
  let frame: CreativeAssignmentFrameV1 | null = null;
  let frameSerial = 0, captureSerial = 0;
  const retained = new Map<string, { attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1 }>();
  const rendered = (attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1) => {
    // Key order is the real native adapter's, not canonical order: a frame that only compares equal
    // to its own sorted projection would hide the very mismatch this file guards.
    frame = Object.freeze({ frameId: `native-frame-${++frameSerial}`, branchId: draft.branchId, graphDigest: draft.graphDigest,
      attempt, renderGeneration: frameSerial, quality: 'exact' as const });
    return { code: 'draft-ready' as const, draft, frame, evidence: [{ evidenceId: `native-proof-${frameSerial}`, binding: {
      attempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: frame.frameId, renderGeneration: frameSerial, quality: 'exact' as const,
      contextManifestDigest: candidateDeps?.capturePublicationContext?.(attempt, draft)?.manifestDigest ?? null,
    }, clauseIds: [], channel: 'mechanical' as const, kind: 'whole-photo-exact' as const, status: 'proven' as const, proofDigest: 'd'.repeat(64), reason: null }] };
  };
  const adapter: CreativePartnerCandidateAdapterV1 = {
    readOnlyKeptGraph: () => null,
    prepareManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    acceptManualDemonstration: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    admitDraftGraph: vi.fn<CreativePartnerCandidateAdapterV1['admitDraftGraph']>(async () => ({ code: 'admitted', capability: 'admitted', protection: 'compatible' })),
    // The exact identities a review binds to: the immutable source for `reference`, the requested
    // native frame's own branch and frame for `derived`. A wrong frame here is a wrong before/after.
    captureProviderImage: vi.fn<CreativePartnerCandidateAdapterV1['captureProviderImage']>(async input => {
      const partId = `cp-image-${++captureSerial}`;
      if (input.role === 'derived' && !input.frame) return { code: 'refused', reason: 'invalid-input' };
      return { code: 'captured', capture: { partId, dataUrl }, isCurrent: () => true,
        part: { partId, role: input.role, source: { ...source }, digest, width: 1, height: 1, bytes: png.length,
          branchId: input.role === 'derived' ? input.frame!.branchId : input.role === 'reference' ? 'cp-source-branch' : null,
          frameId: input.role === 'derived' ? input.frame!.frameId : input.role === 'reference' ? 'cp-source-frame' : null } };
    }),
    captureComparison: vi.fn<CreativePartnerCandidateAdapterV1['captureComparison']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    getSource: () => source, isFrameCurrent: candidate => candidate === frame,
    adoptRegion: vi.fn<CreativePartnerCandidateAdapterV1['adoptRegion']>(async () => ({ code: 'refused', reason: 'unsupported' })), releaseRegion: vi.fn(),
    freezeProtection: vi.fn<CreativePartnerCandidateAdapterV1['freezeProtection']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    releaseProtection: vi.fn<CreativePartnerCandidateAdapterV1['releaseProtection']>(() => false),
    native: {
      prepare: vi.fn<CreativePartnerCandidateAdapterV1['native']['prepare']>(async (attempt, draft) => { retained.set(draft.branchId, { attempt, draft }); return rendered(attempt, draft); }),
      show: vi.fn<CreativePartnerCandidateAdapterV1['native']['show']>(async (attempt, branchId) => {
        const held = retained.get(branchId);
        return held?.attempt === attempt ? rendered(attempt, held.draft) : { code: 'refused', reason: 'stale-attempt' };
      }), dismissPreview: vi.fn(), release: vi.fn(), isCurrent: () => true,
    },
    preparePublicationReview: vi.fn<CreativePartnerCandidateAdapterV1['preparePublicationReview']>((attempt, branchId) => {
      if (!frame || attempt !== frame.attempt) return { code: 'refused', reason: 'stale-attempt' };
      return { reviewId: `native-review-${frameSerial}`, source, branchId, graphDigest: frame.graphDigest, finalFrameId: frame.frameId,
        proofDigests: ['d'.repeat(64)], destination: 'active-document', count: 1 } satisfies CreativeAssignmentPublicationReviewV1;
    }),
    keep: vi.fn<CreativePartnerCandidateAdapterV1['keep']>(async review => ({ code: 'refused', reason: 'publication-refused', reviewId: review.reviewId })),
    dismissPreview: vi.fn(() => true), recoveryRequired: () => false, dispose: vi.fn(),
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
  const approveSharing = async () => {
    await vi.waitFor(() => expect(session.provider.getView().review).not.toBeNull());
    expect(requests).toEqual([]);
    expect(session.provider.approve(session.provider.getView().review!.reviewId)).toBe(true);
  };
  return { session, adapter, document, requests, submit, approveSharing, allowance: () => session.client.getView().allowance };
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
    await vi.waitFor(() => expect(f.requests.map(request => request.purpose)).toEqual(['proposal', 'review']));
    await vi.waitFor(() => expect(f.session.client.getView().execution).toBe('idle'));
    const draft = f.session.client.getView().currentDraft;
    expect(draft).not.toBeNull();

    // A correction reuses the same reviewed words, so the same coverage still holds. Its request
    // carries the current draft as the `derived` image and names no frame of its own: the host has
    // to resolve the live native frame it already registered for that branch.
    await f.submit('Make it warmer');
    await vi.waitFor(() => expect(f.requests.map(request => request.purpose)).toEqual(['proposal', 'review', 'proposal', 'review']));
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
    await vi.waitFor(() => expect(f.requests.map(request => request.purpose)).toEqual(['proposal', 'review', 'revision', 'review']));
    await vi.waitFor(() => expect(f.session.client.getView().execution).toBe('idle'));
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
    await vi.waitFor(() => expect(f.session.client.getView().decision?.kind).toBe('partial'));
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
});
