import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentFrameV1, CreativeAssignmentPublicationReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerCandidateAdapterV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativePartnerCanvasSessionV1, type CreativePartnerCanvasDependenciesV1 } from './creativePartnerCanvasHost';
import type { CreativePartnerCanvasSessionV1 } from './creativePartnerCanvasTypes';

const mocked = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@/ui/canvas/agent/creativePartnerCandidateAdapter', () => ({ createCreativePartnerCandidateAdapterV1: mocked.create }));
const sessions: CreativePartnerCanvasSessionV1[] = [];
afterEach(() => { for (const session of sessions.splice(0)) session.dispose(); vi.clearAllMocks(); });

function fixture() {
  const document = createBlankDocument(9, 5);
  const source = { ...creativeAssignmentSourceFixtureV1(), documentId: document.id, revision: document.revision };
  let frame: CreativeAssignmentFrameV1 | null = null;
  let originalReview: CreativeAssignmentPublicationReviewV1 | null = null;
  const adapter: CreativePartnerCandidateAdapterV1 = {
    readOnlyKeptGraph: () => null,
    admitDraftGraph: vi.fn<CreativePartnerCandidateAdapterV1['admitDraftGraph']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    captureProviderImage: vi.fn<CreativePartnerCandidateAdapterV1['captureProviderImage']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    captureComparison: vi.fn<CreativePartnerCandidateAdapterV1['captureComparison']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    getSource: () => source, isFrameCurrent: candidate => candidate === frame,
    adoptRegion: vi.fn<CreativePartnerCandidateAdapterV1['adoptRegion']>(async () => ({ code: 'refused', reason: 'unsupported' })), releaseRegion: vi.fn(),
    native: {
      prepare: vi.fn<CreativePartnerCandidateAdapterV1['native']['prepare']>(async (attempt, draft) => {
        frame = { attempt, branchId: draft.branchId, frameId: 'native-frame', graphDigest: draft.graphDigest, quality: 'exact', renderGeneration: 1 };
        return { code: 'draft-ready', draft, frame, evidence: [{ evidenceId: 'native-proof', binding: {
          attempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: frame.frameId, renderGeneration: 1, quality: 'exact', contextManifestDigest: null,
        }, clauseIds: [], channel: 'mechanical', kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null }] };
      }),
      show: vi.fn<CreativePartnerCandidateAdapterV1['native']['show']>(async () => ({ code: 'refused', reason: 'unsupported' })), dismissPreview: vi.fn(), release: vi.fn(), isCurrent: () => true,
    },
    preparePublicationReview: vi.fn<CreativePartnerCandidateAdapterV1['preparePublicationReview']>((attempt, branchId) => {
      if (!frame || attempt !== frame.attempt) return { code: 'refused', reason: 'stale-attempt' };
      originalReview = { reviewId: 'native-review', source, branchId, graphDigest: frame.graphDigest, finalFrameId: frame.frameId,
        proofDigests: ['d'.repeat(64)], destination: 'active-document', count: 1 };
      return originalReview;
    }),
    keep: vi.fn<CreativePartnerCandidateAdapterV1['keep']>(async review => ({ code: 'refused', reason: 'publication-refused', reviewId: review.reviewId })),
    dismissPreview: vi.fn(() => true), recoveryRequired: () => false, dispose: vi.fn(),
  };
  mocked.create.mockResolvedValue(adapter);
  const environment = { document, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer: {} as Compositor, documentEpoch: 0, contextGeneration: 1 };
  let admissionAvailable = true;
  useEditorStore.setState({ document });
  const ports: CreativePartnerCanvasDependenciesV1 = { readEnvironment: () => admissionAvailable ? environment : null,
    previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })), previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })), awaitDisplayedTransientFrame: vi.fn(async () => null),
    liveFrame: () => null, markDirty: vi.fn(), requestRegion: vi.fn(async () => null), previewRegion: vi.fn(), subscribeRuntimeInvalidation: () => () => undefined };
  const session = createCreativePartnerCanvasSessionV1(ports); sessions.push(session);
  const ready = async () => {
    expect(await session.admitSource(document)).toEqual({ code: 'admitted' });
    expect(session.client.dispatch({ type: 'submit', text: 'Warmer overall', context: session.client.getView().inputContext }).code).toBe('accepted');
    await vi.waitFor(() => expect(session.client.getView().publicationReview).not.toBeNull());
    return session.client.getView().publicationReview!;
  };
  return { session, adapter, document, environment, ready, setAdmissionAvailable: (value: boolean) => { admissionAvailable = value; }, originalReview: () => originalReview };
}

describe('private Creative Partner host boundaries (mock native adapter)', () => {
  it('opens unbound without capture, admission, native work, or document mutation', () => {
    const f = fixture();
    const before = useEditorStore.getState().document;
    expect(mocked.create).not.toHaveBeenCalled();
    expect(f.session.client.getView().source).toBeNull();
    expect(f.session.client.dispatch({ type: 'submit', text: 'Warmer', context: null })).toEqual({ code: 'refused', reason: 'needs-source' });
    expect(f.adapter.native.prepare).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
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
});
