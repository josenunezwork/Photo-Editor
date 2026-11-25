import { describe, expect, it } from 'vitest';
import { retainGeneralImageHostQualityReview } from '@/automationRuntime/generalImage/generalImageQualityReview';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext, type GeneralImageQualityView } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

// w14 s01 critic calls 6-17 shared one instructions hash, yet cached_tokens was non-zero only where text.format matched the previous call.
/** A capture of `pairs` matched source/candidate crops: a full pair, then native-detail pairs, named as the host names them. */
function critic(pairs: number, digest: string): GeneralImageModelRequest {
  const rects = Array.from({ length: pairs }, (_, index) => index === 0 ? { x: 0, y: 0, width: 100, height: 100 } : { x: index * 10, y: index * 5, width: 20, height: 20 });
  const views: GeneralImageQualityView[] = rects.flatMap((sourceRect, pair) => (['source', 'candidate'] as const).map((role, offset) => ({
    viewId: `quality-view-${pair * 2 + offset}`, previewIndex: pair * 2 + offset, assetId: role, role, kind: pair === 0 ? 'individual-full' as const : 'native-detail' as const,
    width: sourceRect.width, height: sourceRect.height, sourceRect, scale: 'native' as const, previewSha256: 'd'.repeat(64),
  })));
  const qualityEvidence: GeneralImageQualityReviewContext = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: 'cache-task', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), sourceWidth: 100, sourceHeight: 100, detailAvailability: 'available', viewSetDigest: digest, views };
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'cache-task', intentEpoch: 0, role: 'critic', routingPolicyId: 'policy', routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 100,
    planAllowed: false, goal: 'Recolor the panel and keep its edge clean.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }], journal: [],
    previews: views.map(view => ({ assetId: view.assetId, role: view.role, width: view.width, height: view.height, dataUrl: 'data:image/png;base64,cHJldmlldw==', ...(view.kind === 'native-detail' ? { crop: { ...view.sourceRect!, sourceWidth: 100, sourceHeight: 100 } } : {}) })),
    feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 2, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
    requirements: [{ id: 'req-1', text: 'Recolor the panel.' }, { id: 'req-2', text: 'Keep the panel edge clean.' }], step: 3, qualityEvidence,
  };
}
const format = (request: GeneralImageModelRequest) => JSON.stringify({ type: 'json_schema', name: 'general_image_proposal', strict: true, schema: prepareGeneralImageModelContract(request).schema });
const finding: GeneralImageQualityFinding = { requirementId: 'req-2', viewIds: ['quality-view-2', 'quality-view-3'], bbox: { x: 0.12, y: 0.06, width: 0.1, height: 0.1 }, category: 'matte-edge', sourceObservation: 'The source edge is crisp.', candidateObservation: 'A pale rim follows the recolored edge.', origin: 'introduced', disposition: 'defect', severity: 'minor', confidence: 'high', suggestedIntervention: 'local-compositing' };
function review(findings: readonly unknown[], digest?: string | null) {
  return { proposal: { kind: 'critique', verdict: 'revise', uncertainReason: null, summary: 'The edge needs a cleanup.', issues: ['A pale rim follows the recolored edge.'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'], sourceComparison: {
    revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient',
    requirements: [{ requirementId: 'req-1', sourceObservation: 'The panel is gray.', candidateObservation: 'The panel is teal.', result: 'met' }, { requirementId: 'req-2', sourceObservation: 'The edge is crisp.', candidateObservation: 'A pale rim remains.', result: 'unmet' }],
    preservation: { sourceLandmarks: ['Panel edge'], candidateDifferences: ['Panel color'], result: 'preserved' },
    localizedEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ...(digest === undefined ? {} : { viewSetDigest: digest }), findings },
  } } };
}
const critique = (proposal: GeneralImageProposal) => { if (proposal.kind !== 'critique') throw new Error('expected a critique'); return proposal; };

describe('cache-stable critic schema', () => {
  it('keeps text.format byte-identical across captures of one task with different view counts and digests', () => {
    const six = critic(3, 'c'.repeat(64)), eight = critic(4, 'e'.repeat(64));
    expect(six.qualityEvidence).not.toEqual(eight.qualityEvidence);
    expect(format(six)).toBe(format(eight));
    expect(format(six)).not.toContain('c'.repeat(64));
    expect(format(six)).not.toContain('e'.repeat(64));
  });

  it('injects the host digest so the retained envelope still validates, and refuses a legacy digest for another view set', () => {
    const request = critic(3, 'c'.repeat(64));
    const host = critique(validateGeneralImageModelProposal(review([finding]), request));
    expect(host).toMatchObject({ verdict: 'revise', qualityEvidence: { viewSetDigest: 'c'.repeat(64), findings: [finding] } });
    expect(retainGeneralImageHostQualityReview(host, request.qualityEvidence as GeneralImageQualityReviewContext, request.requirements)).not.toBeNull();
    expect(validateGeneralImageModelProposal(review([finding], 'c'.repeat(64)), request)).toEqual(host);
    expect(validateGeneralImageModelProposal(review([finding], null), request)).toEqual(host);
    expect(() => validateGeneralImageModelProposal(review([finding], 'e'.repeat(64)), request)).toThrow(expect.objectContaining({ reason: 'invalid-proposal', detail: expect.stringContaining('names another view set') }));
  });

  it('drops a finding that cites a view outside this capture instead of discarding the review', () => {
    const request = critic(3, 'c'.repeat(64));
    const outside = { ...finding, viewIds: ['quality-view-6', 'quality-view-7'] };
    expect(critique(validateGeneralImageModelProposal(review([outside, finding]), request))).toMatchObject({ verdict: 'revise', qualityEvidence: { findings: [finding] } });
  });
});
