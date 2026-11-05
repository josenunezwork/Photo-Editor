import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext, type GeneralImageQualityView } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { modelText } from './modelContractTestView';

const full = { x: 0, y: 0, width: 100, height: 100 };
const views: readonly GeneralImageQualityView[] = (['source', 'candidate'] as const).map((role, previewIndex) => ({ viewId: `quality-view-${previewIndex}`, previewIndex, assetId: role, role, kind: 'individual-full', width: 100, height: 100, sourceRect: full, scale: 'native', previewSha256: 'd'.repeat(64) }));
const previews: readonly GeneralImagePreview[] = views.map(view => ({ assetId: view.assetId, role: view.role, width: 100, height: 100, dataUrl: 'data:image/png;base64,cHJldmlldw==' }));
const context: GeneralImageQualityReviewContext = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: 'prior-task', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), sourceWidth: 100, sourceHeight: 100, detailAvailability: 'available', viewSetDigest: 'c'.repeat(64), views };
const critic: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: context.taskId, intentEpoch: 0, role: 'critic', routingPolicyId: 'policy', routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 100,
  planAllowed: false, goal: 'Composite the woman with clean edges.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }], journal: [], previews,
  feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Clean subject edges.' }], step: 1, qualityEvidence: context,
};
const priorBox = { x: 0.2, y: 0.2, width: 0.1, height: 0.1 };
const prior = [{ bbox: priorBox, severity: 'minor', category: 'matte-edge' }];
const withPrior = (findings: readonly unknown[] = prior, request: GeneralImageModelRequest = critic) => ({ ...request, priorOpenFindings: findings }) as GeneralImageModelRequest;

function finding(patch: Partial<GeneralImageQualityFinding>): GeneralImageQualityFinding {
  return { requirementId: 'req-1', viewIds: ['quality-view-0', 'quality-view-1'], bbox: priorBox, category: 'matte-edge', sourceObservation: 'The source sleeve edge is clean.', candidateObservation: 'The candidate sleeve edge is clean now.', origin: 'inherited', disposition: 'nonissue', severity: 'none', confidence: 'high', suggestedIntervention: 'none', ...patch };
}
function critique(findings: readonly GeneralImageQualityFinding[], verdict: 'accept' | 'revise' = 'accept') {
  return { proposal: {
    kind: 'critique', verdict, uncertainReason: null, summary: 'The edges are clean.', issues: verdict === 'accept' ? [] : ['A pale rim remains at the sleeve.'], metRequirementIds: verdict === 'accept' ? ['req-1'] : [], unmetRequirementIds: verdict === 'accept' ? [] : ['req-1'],
    sourceComparison: {
      revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient',
      requirements: [{ requirementId: 'req-1', sourceObservation: 'The source subject has clean edges.', candidateObservation: verdict === 'accept' ? 'The candidate subject edges are clean.' : 'A pale rim remains on the candidate sleeve.', result: verdict === 'accept' ? 'met' : 'unmet' }],
      preservation: { sourceLandmarks: ['Subject sleeve'], candidateDifferences: ['Composited into the office scene'], result: 'preserved' },
      localizedEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: null, findings },
    },
  } };
}
const UNDISPOSED = { verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: 'Localized evidence does not dispose every open finding from the prior review.', metRequirementIds: [], unmetRequirementIds: [] };

describe('prior open findings must be disposed before an accept', () => {
  it('projects an accept that omits a prior open box to uncertain', () => {
    expect(validateGeneralImageModelProposal(critique([]), withPrior())).toMatchObject(UNDISPOSED);
    expect(validateGeneralImageModelProposal(critique([finding({ bbox: { x: 0.7, y: 0.7, width: 0.1, height: 0.1 } })]), withPrior())).toMatchObject(UNDISPOSED);
  });

  it('keeps an accept whose localized finding disposes the prior box as a nonissue or an uncertain observation', () => {
    expect(validateGeneralImageModelProposal(critique([finding({})]), withPrior())).toMatchObject({ verdict: 'accept', metRequirementIds: ['req-1'], unmetRequirementIds: [] });
    expect(validateGeneralImageModelProposal(critique([finding({ disposition: 'uncertain', origin: 'uncertain', severity: 'minor', confidence: 'low', suggestedIntervention: 'request-evidence' })]), withPrior())).toMatchObject({ verdict: 'accept' });
    // The shared 0.015 pad: a finding just beside the box still counts.
    expect(validateGeneralImageModelProposal(critique([finding({ bbox: { x: 0.31, y: 0.2, width: 0.1, height: 0.1 } })]), withPrior())).toMatchObject({ verdict: 'accept' });
  });

  it('requires every prior box, not just one', () => {
    const two = [...prior, { bbox: { x: 0.6, y: 0.6, width: 0.1, height: 0.1 }, severity: 'major', category: 'contact' }];
    expect(validateGeneralImageModelProposal(critique([finding({})]), withPrior(two))).toMatchObject(UNDISPOSED);
    expect(validateGeneralImageModelProposal(critique([finding({}), finding({ bbox: two[1]!.bbox, category: 'contact' })]), withPrior(two))).toMatchObject({ verdict: 'accept' });
  });

  it('never changes a non-accept verdict', () => {
    const revise = critique([finding({ disposition: 'defect', severity: 'minor', confidence: 'high', suggestedIntervention: 'local-compositing', bbox: { x: 0.7, y: 0.7, width: 0.1, height: 0.1 }, candidateObservation: 'A pale rim remains on the sleeve.' })], 'revise');
    expect(validateGeneralImageModelProposal(revise, withPrior())).toEqual(validateGeneralImageModelProposal(revise, critic));
    expect(validateGeneralImageModelProposal(revise, withPrior())).toMatchObject({ verdict: 'revise' });
  });

  it('leaves projections and instructions unchanged without priorOpenFindings, with an empty list, or with malformed entries', () => {
    for (const proposal of [critique([]), critique([finding({})])]) {
      const baseline = validateGeneralImageModelProposal(proposal, critic);
      expect(baseline).toMatchObject({ verdict: 'accept' });
      expect(validateGeneralImageModelProposal(proposal, withPrior([]))).toEqual(baseline);
      expect(validateGeneralImageModelProposal(proposal, withPrior([{ bbox: { x: 'a' }, severity: 'minor', category: 'matte-edge' }, null] as unknown[]))).toEqual(baseline);
    }
    const baseline = prepareGeneralImageModelContract(critic);
    expect(prepareGeneralImageModelContract(withPrior([]))).toEqual(baseline);
    expect(modelText(baseline)).not.toContain('The prior review left these findings open');
  });

  it('lists the prior boxes in critic instructions only when localized evidence is negotiated', () => {
    const text = modelText(prepareGeneralImageModelContract(withPrior()));
    expect(text).toContain(' The prior review left these findings open (normalized source boxes): [x 0.2000, y 0.2000, w 0.1000, h 0.1000] minor matte-edge. Give each one a localized finding at that box, either still a defect or a nonissue when it is gone; an accept that leaves one without a finding is not established.');
    const { qualityEvidence: _quality, ...plain } = critic;
    expect(modelText(prepareGeneralImageModelContract(withPrior(prior, plain as GeneralImageModelRequest)))).not.toContain('The prior review left');
    const planner = { ...plain, role: 'planner', planAllowed: true, routing: { route: 'routine', reason: 'routine' }, requirements: [{ id: 'req-1', text: 'Clean subject edges.', status: 'open' }] } as GeneralImageModelRequest;
    expect(modelText(prepareGeneralImageModelContract(withPrior(prior, planner)))).not.toContain('The prior review left');
  });
});
