import { describe, expect, it } from 'vitest';
import type { Doubt, Verdict } from './layerProgramTypes';
import {
  CALIBRATED_PRIMITIVE_CALIBRATION, compareLayerProgramVerdicts, compareReviewerDecidedPaidVerdicts, reviewFindingsToDoubts,
  synthesizeVerdict, type ReviewModelFinding,
} from './reviewContract';

// The critic's findings in the shape of the live g-nearmiss short-2 and short-3 replies (watch cable, 2026-12-09), turned
// into doubts by the production calibration under each draft's own layer kind. No reply text or photo is used.
const at = { left: 5000, top: 4000, right: 6000, bottom: 5000 };
const f = (primitive: ReviewModelFinding['primitive'], severity: 'minor' | 'major' | 'critical'): ReviewModelFinding =>
  ({ layerId: 'remove-cable', primitive, about: 'what', result: 'fail', box: at, preExisting: false, matchesControl: false,
    severity, note: `${severity} ${primitive}` } as ReviewModelFinding);
const verdictOf = (findings: readonly ReviewModelFinding[], kind: 'patch-inpaint' | 'patch-generative', measured: readonly Doubt[] = []): Verdict =>
  synthesizeVerdict({ measuredDoubts: measured, calibration: CALIBRATED_PRIMITIVE_CALIBRATION,
    reviewDoubts: reviewFindingsToDoubts(findings, { 'remove-cable': kind }, CALIBRATED_PRIMITIVE_CALIBRATION) });

const SHORT2_LOCAL = verdictOf([f('edit-effect', 'major'), f('edit-effect', 'major'), f('surface', 'major'), f('surface', 'major')], 'patch-inpaint');
const SHORT2_LOCAL_REPAIR = verdictOf([f('edit-effect', 'critical'), f('seam', 'major'), f('surface', 'major')], 'patch-inpaint');
const SHORT2_PAID = verdictOf([f('surface', 'major'), f('surface', 'minor')], 'patch-generative');
const SHORT3_LOCAL = verdictOf([f('edit-effect', 'major'), f('surface', 'major'), f('surface', 'major')], 'patch-inpaint');
const SHORT3_PAID = verdictOf([f('surface', 'minor'), f('surface', 'minor')], 'patch-generative');
const measuredGate: Doubt = { layerId: 'remove-cable', primitive: 'seam', about: 'what', from: 'measured', gating: true, box: null, note: 'measured' };
const gating = (verdict: Verdict) => verdict.doubts.filter(doubt => doubt.gating).length;

describe('compareReviewerDecidedPaidVerdicts', () => {
  it('replays the calibration asymmetry that rolled back short-2 and short-3', () => {
    // The same `surface` finding gates on the generative layer and advises on the inpaint layer.
    expect([gating(SHORT2_PAID), gating(SHORT2_LOCAL), gating(SHORT2_LOCAL_REPAIR)]).toEqual([2, 0, 0]);
    expect([gating(SHORT3_PAID), gating(SHORT3_LOCAL)]).toEqual([2, 0]);
    // The general order ranks the lighter paid reading worse: the rollback seen live.
    expect(compareLayerProgramVerdicts(SHORT2_PAID, SHORT2_LOCAL)).toBeGreaterThan(0);
    expect(compareLayerProgramVerdicts(SHORT3_PAID, SHORT3_LOCAL)).toBeGreaterThan(0);
  });

  it('lets the critic reading decide: short-2 and short-3 paid drafts rank better than their local drafts', () => {
    expect(compareReviewerDecidedPaidVerdicts(SHORT2_PAID, SHORT2_LOCAL)).toBeLessThan(0);
    expect(compareReviewerDecidedPaidVerdicts(SHORT2_PAID, SHORT2_LOCAL_REPAIR)).toBeLessThan(0);
    expect(compareReviewerDecidedPaidVerdicts(SHORT3_PAID, SHORT3_LOCAL)).toBeLessThan(0);
  });

  it('keeps a clean local draft over a paid draft with a gating protected-detail finding', () => {
    const clean = synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] });
    const paid = verdictOf([f('protected-detail', 'minor')], 'patch-generative');
    expect(compareReviewerDecidedPaidVerdicts(paid, clean)).toBeGreaterThan(0);
    // Also against a local draft with heavier advisory findings: protected detail ranks before severity.
    const gatingDetail: Verdict = { state: 'partial', doubts: [{ ...paid.doubts[0]!, gating: true }] };
    expect(compareReviewerDecidedPaidVerdicts(gatingDetail, SHORT2_LOCAL)).toBeGreaterThan(0);
  });

  it('keeps measured gating doubts ahead of the critic reading', () => {
    const paid = verdictOf([f('surface', 'minor')], 'patch-generative', [measuredGate]);
    expect(compareReviewerDecidedPaidVerdicts(paid, SHORT2_LOCAL)).toBeGreaterThan(0);
    expect(compareReviewerDecidedPaidVerdicts(SHORT2_PAID, verdictOf([f('surface', 'major')], 'patch-inpaint', [measuredGate]))).toBeLessThan(0);
  });

  it('an unreviewed paid draft never wins, and equal readings tie (a tie rolls back)', () => {
    expect(compareReviewerDecidedPaidVerdicts({ ...SHORT2_PAID, reviewIncomplete: true }, SHORT2_LOCAL)).toBeGreaterThan(0);
    const same = verdictOf([f('surface', 'major')], 'patch-inpaint');
    expect(compareReviewerDecidedPaidVerdicts(same, same)).toBe(0);
  });

  // Post-check g-reviewerpath (2026-12-09): three ordering gaps reproduced at $0, plus two cheap low findings.
  it('M1: a critical gating finding on the paid draft keeps the local draft even against three advisory majors', () => {
    const paid = verdictOf([f('surface', 'critical')], 'patch-generative');
    const local = verdictOf([f('edit-effect', 'major'), f('edit-effect', 'major'), f('seam', 'major')], 'patch-inpaint');
    expect(gating(paid)).toBe(1);
    expect(compareReviewerDecidedPaidVerdicts(paid, local)).toBeGreaterThan(0);
  });

  it('M2: a paid draft the critic fails on intent loses to a local draft with only surface majors', () => {
    const paid = verdictOf([f('intent', 'major')], 'patch-generative');
    const local = verdictOf([f('surface', 'major'), f('surface', 'major')], 'patch-inpaint');
    expect(compareReviewerDecidedPaidVerdicts(paid, local)).toBeGreaterThan(0);
  });

  it('M3: protected detail is compared by findingId, not by count', () => {
    const detail = (findingId: string, severity: 'minor' | 'major'): Doubt => ({ findingId, layerId: 'remove-cable', primitive: 'protected-detail',
      about: 'what', from: 'review', gating: false, box: null, severity, note: findingId });
    const local: Verdict = { state: 'look', doubts: [detail('d-local', 'major'), verdictOf([f('edit-effect', 'major')], 'patch-inpaint').doubts[0]!] };
    const fresh: Verdict = { state: 'look', doubts: [detail('d-paid', 'minor'), verdictOf([f('surface', 'minor')], 'patch-generative').doubts[0]!] };
    expect(compareReviewerDecidedPaidVerdicts(fresh, local)).toBeGreaterThan(0);
    // The same finding carried over from the local draft is not new: the critic's reading decides.
    const carried: Verdict = { state: 'look', doubts: [detail('d-local', 'minor'), verdictOf([f('surface', 'minor')], 'patch-generative').doubts[0]!] };
    expect(compareReviewerDecidedPaidVerdicts(carried, local)).toBeLessThan(0);
  });

  it('L1: a paid draft made partial by cannot-meet loses even with a lighter reading', () => {
    const paid = synthesizeVerdict({ measuredDoubts: [], cannotMeet: true, calibration: CALIBRATED_PRIMITIVE_CALIBRATION,
      reviewDoubts: reviewFindingsToDoubts([f('seam', 'minor')], { 'remove-cable': 'patch-generative' }, CALIBRATED_PRIMITIVE_CALIBRATION) });
    expect([paid.state, gating(paid)]).toEqual(['partial', 0]);
    expect(compareReviewerDecidedPaidVerdicts(paid, SHORT2_LOCAL)).toBeGreaterThan(0);
  });

  it('L2: an advisory measured note without a severity weighs as minor, not major', () => {
    const paid = verdictOf([f('surface', 'major')], 'patch-generative');
    const note: Doubt = { layerId: 'remove-cable', primitive: 'seam', about: 'what', from: 'measured', gating: false, box: null, note: 'measured note' };
    const local = verdictOf([f('surface', 'minor')], 'patch-inpaint', [note]);
    expect(compareReviewerDecidedPaidVerdicts(paid, local)).toBeGreaterThan(0);
  });
});
