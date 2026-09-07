import { describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { createCreativePartnerProviderHostV1 } from './creativePartnerProviderHost';

const transport = vi.hoisted(() => vi.fn(async () => ({ code: 'refused', reason: 'provider-unavailable' })));
vi.mock('@/lib/automation/provider/creativePartnerBrowserTurn', () => ({ runCreativePartnerBrowserTurnV1: transport }));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async original => ({ ...await original<typeof import('@/lib/automation/provider/agentBrowserProviderTurn')>(), agentBrowserProviderTurnAvailable: () => true }));

async function fixture() {
  transport.mockClear();
  const request: CreativeAssignmentStageRequestV1 = { attempt: { ...creativeAssignmentAttemptFixtureV1(), origin: 'model' },
    brief: creativeAssignmentBriefFixtureV1(), graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
    currentDraft: null, scope: { kind: 'whole-photo' } };
  let view = creativeAssignmentViewFixtureV1({ source: request.attempt.source, brief: request.brief, execution: 'idle',
    sessionId: request.attempt.sessionId, assignmentId: request.attempt.assignmentId,
    inputContext: { sourceDigest: request.attempt.source.sourceDigest, intentRevision: request.attempt.intentRevision, workEpoch: request.attempt.workEpoch, parentBranchId: null, decisionId: null } });
  const localStages: CreativeAssignmentStagePortsV1 = { observe: async value => ({ code: 'observed', source: value.attempt.source }),
    interpret: async value => ({ code: 'interpreted', brief: value.brief, graph: value.graph }),
    propose: async () => ({ code: 'refused', reason: 'unsupported' }), render: async () => ({ code: 'refused', reason: 'unsupported' }),
    evaluate: async () => ({ code: 'refused', reason: 'unsupported' }), release() {}, dismissPreview() {} };
  const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([100, 80, 60, 255]) });
  const digest = await sha256Bytes(png);
  let live = true;
  const capture = vi.fn(async () => ({ part: { partId: 'original', role: 'original' as const, source: request.attempt.source,
    branchId: null, frameId: null, digest, width: 1, height: 1, bytes: png.length },
    capture: { partId: 'original', dataUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...png)) }, isCurrent: () => live }));
  const continued = vi.fn();
  const host = createCreativePartnerProviderHostV1({ localStages, capture, getAssignment: () => view, isCurrent: () => live,
    onCoverageChanged() {}, continueReviewed: continued });
  host.bindSource(request.attempt.source);
  const review = async () => {
    host.controls.setRoute('model');
    view = { ...view, execution: 'awaiting-choice', decision: { decisionId: 'sharing', kind: 'permission', attempt: request.attempt,
      branchIds: [], clauseIds: [], delegatedResolutionAllowed: false } };
    await host.sharingNeeded(request);
    return host.controls.getView().review!;
  };
  return { host, request, review, capture, continued, stale() { live = false; }, stop() { view = { ...view, execution: 'stopped', decision: null }; host.assignmentChanged(); } };
}

describe('private provider host review boundary', () => {
  it('opens and changes route without captures or transport, then reviews exact local capture', async () => {
    const f = await fixture();
    f.host.controls.setRoute('model');
    expect(f.capture).not.toHaveBeenCalled(); expect(transport).not.toHaveBeenCalled();
    const review = await f.review();
    expect(review.images[0]?.partId).toBe('original'); expect(f.capture).toHaveBeenCalledOnce();
    expect(transport).not.toHaveBeenCalled(); expect(f.continued).not.toHaveBeenCalled();
    expect(f.host.controls.approve('different-review')).toBe(false);
    expect(f.host.controls.approve(review.reviewId)).toBe(true);
    expect(f.continued).toHaveBeenCalledOnce(); expect(transport).not.toHaveBeenCalled();
    expect(f.host.controls.approve(review.reviewId)).toBe(false);
    f.host.dispose();
  });
  it('refuses stale capture approval and cannot resume a cancelled permission decision', async () => {
    const f = await fixture(); const review = await f.review(); f.stale();
    expect(f.host.controls.approve(review.reviewId)).toBe(false); expect(f.continued).not.toHaveBeenCalled();
    f.stop(); expect(f.host.controls.getView().review).toBeNull();
    expect(f.host.controls.approve(review.reviewId)).toBe(false); expect(transport).not.toHaveBeenCalled();
    f.host.dispose();
  });
  it('requires native-bound lineage before copied sources can become covered', async () => {
    const f = await fixture(); const review = await f.review();
    f.host.bindSource({ ...f.request.attempt.source, sourceDigest: 'b'.repeat(64) });
    expect(f.host.controls.approve(review.reviewId)).toBe(false);
    expect(f.host.composition.coverage.admit(f.request.attempt, 'propose').code).toBe('refused');
    expect(transport).not.toHaveBeenCalled(); f.host.dispose();
  });
});
