import { describe, expect, it } from 'vitest';
import type { GeneralImageCandidate, GeneralImageVerifiedFacts } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_DEADLINE_RESERVE_MS, generalImageCycleEstimate, generalImageCycleFits, generalImageMinorFindingDelivery } from './generalImageDeadlineReserve';

const finding = (origin: GeneralImageQualityFinding['origin'] = 'inherited', size = 0.1, severity: GeneralImageQualityFinding['severity'] = 'minor'): GeneralImageQualityFinding => ({ requirementId: 'r1', viewIds: ['v1'], bbox: { x: 0.1, y: 0.1, width: size, height: size }, category: 'matte-edge', sourceObservation: 'clean', candidateObservation: 'faint rim', origin, disposition: 'defect', severity, confidence: 'medium', suggestedIntervention: 'local-compositing' });
const candidate = (id: string, findings: readonly GeneralImageQualityFinding[], extra: object = {}): GeneralImageCandidate => ({ id, pixels: { width: 1, height: 1, rgbaBase64: 'AAAA' }, summary: id, measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'revise', reviewSummary: 'Minor rim', reviewRevision: 0, requirementIds: ['r1'], metRequirementIds: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: 'digest', findings }, ...extra });
const facts = (overrides: Partial<GeneralImageVerifiedFacts>): GeneralImageVerifiedFacts => ({ dimensionsMatchSource: true, sourceWidth: 1, sourceHeight: 1, candidateWidth: 1, candidateHeight: 1, totalPixels: 1, changedPixels: 1, sourceAlphaPreserved: true, alphaMismatchPixels: 0, maxAlphaDelta: 0, permissionMaskPresent: false, outsidePermissionPreserved: null, outsidePermissionMismatchPixels: null, maxOutsidePermissionDelta: null, ...overrides });

describe('minor-finding delivery picks the best qualifying review, not the latest', () => {
  it('keeps an earlier single-finding result over a later repair with three (w13 fabric c1 vs c2)', () => {
    const c1 = candidate('c1', [finding('introduced')]);
    expect(generalImageMinorFindingDelivery([c1, candidate('c2', [finding('introduced'), finding('introduced'), finding('introduced')])], 0)).toBe(c1);
  });
  it('prefers inherited-only findings over an introduced one, then smaller finding area', () => {
    const inherited = candidate('inherited', [finding('inherited'), finding('inherited')]);
    expect(generalImageMinorFindingDelivery([inherited, candidate('introduced', [finding('introduced')])], 0)).toBe(inherited);
    const small = candidate('small', [finding('inherited', 0.05)]);
    expect(generalImageMinorFindingDelivery([small, candidate('large', [finding('inherited', 0.3)])], 0)).toBe(small);
  });
  it('ranks failed verified facts and preservation regressions below everything else', () => {
    const clean = candidate('clean', [finding('introduced'), finding('introduced')]);
    expect(generalImageMinorFindingDelivery([clean, candidate('alpha', [finding()], { verifiedFacts: facts({ sourceAlphaPreserved: false }) })], 0)).toBe(clean);
    expect(generalImageMinorFindingDelivery([clean, candidate('regressed', [finding()], { preservation: { result: 'regressed' } })], 0)).toBe(clean);
    expect(generalImageMinorFindingDelivery([clean, candidate('parent', [finding()], { regressedFromParent: true })], 0)).toBe(clean);
  });
  it('gives an equal score to the later review and still refuses unqualified verdicts', () => {
    const later = candidate('c2', [finding()]);
    expect(generalImageMinorFindingDelivery([candidate('c1', [finding()]), later], 0)).toBe(later);
    expect(generalImageMinorFindingDelivery([candidate('major', [finding('inherited', 0.1, 'major')]), candidate('stale', [finding()], { reviewRevision: 1 }), candidate('accepted', [finding()], { review: 'accept' }), candidate('empty', [])], 0)).toBeNull();
    expect(generalImageMinorFindingDelivery([], 0)).toBeNull();
  });
});

describe('an uncertain verdict with no open finding', () => {
  const context = (intentEpoch: number) => ({ qualityReviewContext: { intentEpoch } as GeneralImageCandidate['qualityReviewContext'] });
  it('qualifies after every minor-only revise verdict, and only when current, checked and finding-free (s03 c4)', () => {
    const uncertain = candidate('uncertain', [], { review: 'unreviewed', reviewRevision: null, ...context(0) });
    const minor = candidate('minor', [finding('introduced'), finding('introduced'), finding('introduced')]);
    expect(generalImageMinorFindingDelivery([uncertain, minor], 0)).toBe(minor);
    expect(generalImageMinorFindingDelivery([uncertain, candidate('major', [finding('inherited', 0.1, 'major')])], 0)).toBe(uncertain);
    expect(generalImageMinorFindingDelivery([candidate('stale', [], { review: 'unreviewed', reviewRevision: null, ...context(1) })], 0)).toBeNull();
    expect(generalImageMinorFindingDelivery([candidate('open', [finding()], { review: 'unreviewed', reviewRevision: null, ...context(0) })], 0)).toBeNull();
    expect(generalImageMinorFindingDelivery([candidate('failed', [], { review: 'unreviewed', reviewRevision: null, hardChecks: 'failed', ...context(0) })], 0)).toBeNull();
    expect(generalImageMinorFindingDelivery([{ ...uncertain, qualityEvidence: undefined }], 0)).toBeNull();
  });
});

describe('deadline cycle helpers', () => {
  it('estimates the median of two to four cycles, p75 from five, and defaults before two samples', () => {
    expect(generalImageCycleEstimate([400, 100, 300, 200])).toBe(250);
    expect(generalImageCycleEstimate([101, 200])).toBe(151);
    expect(generalImageCycleEstimate([500, 100, 400, 300, 200])).toBe(400);
    expect(generalImageCycleEstimate([90_000])).toBe(240_000);
    expect(generalImageCycleEstimate([])).toBe(240_000);
  });
  it('does not let one hung cycle pre-empt the rest of the task (s06 W17)', () => {
    expect(generalImageCycleEstimate([126_000, 415_000, 134_000])).toBe(134_000);
    const deadline = 1_200_000;
    expect(generalImageCycleFits(deadline, deadline - 449_000, generalImageCycleEstimate([126_000, 415_000, 134_000]))).toBe(true);
  });
  it('admits a cycle only when it finishes before the delivery reserve', () => {
    expect(GENERAL_IMAGE_DEADLINE_RESERVE_MS).toBe(250_000);
    expect(generalImageCycleFits(330_000, 0, 100_000)).toBe(false);
    expect(generalImageCycleFits(350_000, 0, 100_000)).toBe(true);
  });
});
