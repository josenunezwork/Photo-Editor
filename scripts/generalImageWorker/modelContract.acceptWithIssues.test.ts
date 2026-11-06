import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext, type GeneralImageQualityView } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { validateGeneralImageModelProposal } from './modelContract';

const full = { x: 0, y: 0, width: 100, height: 100 };
const views: GeneralImageQualityView[] = (['source', 'candidate'] as const).map((role, index) => ({ viewId: `quality-view-${index}`, previewIndex: index, assetId: role, role, kind: 'individual-full', width: 100, height: 100, sourceRect: full, scale: 'native', previewSha256: 'd'.repeat(64) }));
const qualityEvidence: GeneralImageQualityReviewContext = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: 'accept-task', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), sourceWidth: 100, sourceHeight: 100, detailAvailability: 'available', viewSetDigest: 'c'.repeat(64), views };
const critic: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'accept-task', intentEpoch: 0, role: 'critic', routingPolicyId: 'policy', routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 100,
  planAllowed: false, goal: 'Recolor the truck deep blue.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }], journal: [],
  previews: views.map(view => ({ assetId: view.assetId, role: view.role, width: 100, height: 100, dataUrl: 'data:image/png;base64,cHJldmlldw==' })),
  feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 2, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the truck body deep blue.' }, { id: 'req-2', text: 'Keep the lamps and trim.' }], step: 4, qualityEvidence,
};
const strip = (severity: GeneralImageQualityFinding['severity']): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds: ['quality-view-0', 'quality-view-1'], bbox: { x: 0.7, y: 0.4, width: 0.04, height: 0.06 }, category: 'matte-edge', sourceObservation: 'Painted panel beside the rear lamp.', candidateObservation: 'A narrow pale strip remains beside the rear lamp.', origin: 'introduced', disposition: 'defect', severity, confidence: 'high', suggestedIntervention: 'local-compositing' });
function accept(findings: readonly GeneralImageQualityFinding[], issues: readonly string[]) {
  return { proposal: { kind: 'critique', verdict: 'accept', uncertainReason: null, summary: 'Recolor reads as deep blue; one small strip remains.', issues, metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [], sourceComparison: {
    revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient',
    requirements: [{ requirementId: 'req-1', sourceObservation: 'The body is white.', candidateObservation: 'The body is deep blue.', result: 'met' }, { requirementId: 'req-2', sourceObservation: 'Lamps and trim are visible.', candidateObservation: 'Lamps and trim remain.', result: 'met' }],
    preservation: { sourceLandmarks: ['Rear lamp', 'Chrome trim'], candidateDifferences: ['Body color'], result: 'preserved' },
    localizedEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, findings },
  } } };
}

describe('accept with open issues', () => {
  it('becomes a revise that keeps its issues and met requirements when no finding is major or critical', () => {
    const issue = 'A narrow pale strip remains beside the rear lamp.';
    expect(validateGeneralImageModelProposal(accept([strip('minor')], [issue]), critic)).toMatchObject({ kind: 'critique', verdict: 'revise', issues: [issue], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [], qualityEvidence: { findings: [strip('minor')] } });
    expect(validateGeneralImageModelProposal(accept([], [issue]), critic)).toMatchObject({ verdict: 'revise', metRequirementIds: ['req-1', 'req-2'] });
    expect(validateGeneralImageModelProposal(accept([strip('minor')], []), critic)).toMatchObject({ verdict: 'accept' });
  });

  it('keeps the host-coerced uncertain path when a major or critical defect is open', () => {
    for (const severity of ['major', 'critical'] as const) {
      expect(validateGeneralImageModelProposal(accept([strip(severity)], ['The strip is conspicuous.']), critic)).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence', issues: ['The strip is conspicuous.'] });
    }
  });
});

type Row = 'met' | 'unmet' | 'unclear';
function critique(verdict: 'accept' | 'revise' | 'reject', rows: readonly [Row, Row], ids: { met: string[]; unmet: string[] }, preservation: 'preserved' | 'unclear' = 'preserved') {
  return { proposal: { kind: 'critique', verdict, uncertainReason: null, summary: 'The body recolor is incomplete.', issues: verdict === 'accept' ? [] : ['The body still shows white panels.'], metRequirementIds: ids.met, unmetRequirementIds: ids.unmet, sourceComparison: {
    revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient',
    requirements: rows.map((result, index) => ({ requirementId: `req-${index + 1}`, sourceObservation: 'Source area is visible.', candidateObservation: 'Candidate area is visible.', result })),
    preservation: { sourceLandmarks: ['Rear lamp'], candidateDifferences: ['Body color'], result: preservation },
    localizedEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, findings: [] },
  } } };
}

// wave40: Claude critics named a definitely unmet requirement beside unclear rows and the host coerced the whole critique to uncertain, stopping the task.
describe('revise or reject with an unmet requirement beside unclear rows', () => {
  it('keeps the critic verdict and keeps unclear requirements out of met', () => {
    expect(validateGeneralImageModelProposal(critique('revise', ['unmet', 'unclear'], { met: [], unmet: ['req-1'] }), critic)).toMatchObject({ verdict: 'revise', summary: 'The body recolor is incomplete.', metRequirementIds: [], unmetRequirementIds: ['req-1'] });
    expect(validateGeneralImageModelProposal(critique('reject', ['unmet', 'unclear'], { met: [], unmet: ['req-1'] }), critic)).toMatchObject({ verdict: 'reject', metRequirementIds: [], unmetRequirementIds: ['req-1'] });
    expect(validateGeneralImageModelProposal(critique('revise', ['unmet', 'met'], { met: ['req-2'], unmet: ['req-1'] }, 'unclear'), critic)).toMatchObject({ verdict: 'revise', metRequirementIds: [], unmetRequirementIds: ['req-1'] });
  });

  it('still coerces accept with unclear rows, revise without an unmet row and mismatched ID lists to uncertain', () => {
    const uncertain = { verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: 'Source comparison does not establish a consistent visual outcome.' };
    expect(validateGeneralImageModelProposal(critique('accept', ['met', 'unclear'], { met: ['req-1'], unmet: [] }), critic)).toMatchObject(uncertain);
    expect(validateGeneralImageModelProposal(critique('revise', ['unclear', 'unclear'], { met: [], unmet: [] }), critic)).toMatchObject(uncertain);
    expect(validateGeneralImageModelProposal(critique('revise', ['unmet', 'unclear'], { met: [], unmet: ['req-1', 'req-2'] }), critic)).toMatchObject(uncertain);
    expect(validateGeneralImageModelProposal(critique('revise', ['unmet', 'unclear'], { met: ['req-2'], unmet: ['req-1'] }), critic)).toMatchObject(uncertain);
  });
});
