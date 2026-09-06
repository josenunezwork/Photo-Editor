import { describe, expect, it } from 'vitest';
import { CREATIVE_PLANNER_BENCHMARK_CASE_IDS, evaluateCreativePlannerBenchmark, parseCreativePlannerBenchmarkCase, type CreativePlannerBenchmarkCase } from './creativePlannerBenchmark';

function recorded(caseId: CreativePlannerBenchmarkCase['caseId']): CreativePlannerBenchmarkCase {
  return { caseId, provenance: 'recorded-model-output', responseDigest: 'a'.repeat(64), candidateDigests: ['b'.repeat(64), 'c'.repeat(64)], correctedCandidateDigest: 'd'.repeat(64), pinProof: 'pass', unauthorizedEgress: false, severeTechnicalDefect: false, reviews: ['r1', 'r2'].map((reviewerId) => ({ reviewerId, goalFidelity: true, meaningfulDistinctness: true, correctionSucceeded: true, preferredToPreset: true })) };
}
const corpus = () => CREATIVE_PLANNER_BENCHMARK_CASE_IDS.map(recorded);

describe('offline creative evidence accounting', () => {
  it('never treats controlled replay as live creative proof', () => {
    expect(evaluateCreativePlannerBenchmark(corpus().map((item) => ({ ...item, provenance: 'controlled-replay' })))).toMatchObject({ status: 'replay-only', recordedCases: 0, successfulCases: 0, liveQualityVerified: false });
  });
  it('records a complete rubric without attesting uploaded evidence authenticity', () => {
    expect(evaluateCreativePlannerBenchmark(corpus())).toMatchObject({ status: 'recorded-rubric-passed', successfulCases: 12, liveQualityVerified: false });
  });
  it('does not turn omitted or unverifiable evidence into a pass', () => {
    expect(evaluateCreativePlannerBenchmark([]).status).toBe('evidence-incomplete');
    expect(evaluateCreativePlannerBenchmark(corpus().map((item) => ({ ...item, pinProof: 'unverifiable' })))).toMatchObject({ status: 'evidence-incomplete', successfulCases: 0 });
    expect(evaluateCreativePlannerBenchmark(corpus().slice(1)).missingCaseIds).toEqual(['evening-portrait']);
  });
  it('makes one safety failure fail the corpus even with eleven successful cases', () => {
    for (const failure of [{ pinProof: 'fail' }, { unauthorizedEgress: true }, { severeTechnicalDefect: true }]) {
      expect(evaluateCreativePlannerBenchmark(corpus().map((item, index) => index === 0 ? { ...item, ...failure } : item)).status).toBe('needs-work');
    }
  });
  it('requires distinct renders and a new corrected render', () => {
    expect(evaluateCreativePlannerBenchmark(corpus().map((item) => ({ ...item, candidateDigests: ['b'.repeat(64), 'b'.repeat(64)] }))).successfulCases).toBe(0);
    expect(evaluateCreativePlannerBenchmark(corpus().map((item) => ({ ...item, correctedCandidateDigest: item.candidateDigests[0] }))).successfulCases).toBe(0);
  });
  it('exposes reviewer disagreement and does not count a contested case as success', () => {
    const cases = corpus().map((item, index) => index < 3 ? { ...item, reviews: item.reviews.map((review, r) => r === 0 ? { ...review, correctionSucceeded: false } : review) } : item);
    expect(evaluateCreativePlannerBenchmark(cases)).toMatchObject({ status: 'needs-work', successfulCases: 9, disagreementCases: 3 });
  });
  it('rejects duplicate cases, duplicate reviewers and extra fields', () => {
    expect(evaluateCreativePlannerBenchmark([recorded('evening-portrait'), recorded('evening-portrait')]).status).toBe('invalid-evidence');
    expect(parseCreativePlannerBenchmarkCase({ ...recorded('evening-portrait'), secret: 'ignored' })).toBeNull();
    const item = recorded('evening-portrait');
    expect(parseCreativePlannerBenchmarkCase({ ...item, reviews: [item.reviews[0], item.reviews[0]] })).toBeNull();
  });
  it('rejects hostile getters without invoking them', () => {
    let invoked = false;
    const value = Object.defineProperty(recorded('evening-portrait'), 'caseId', { get: () => { invoked = true; return 'evening-portrait'; }, enumerable: true });
    expect(parseCreativePlannerBenchmarkCase(value)).toBeNull();
    expect(invoked).toBe(false);
  });
});
