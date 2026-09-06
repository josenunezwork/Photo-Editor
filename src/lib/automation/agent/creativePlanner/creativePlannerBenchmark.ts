import { isExactDataRecord } from '@/lib/automation/guards';

/** Offline evidence accounting, never provider admission or an execution gate. */
export const CREATIVE_PLANNER_BENCHMARK_CASE_IDS = Object.freeze([
  'evening-portrait', 'restaurant-table', 'overcast-street', 'bright-interior',
  'woodland-walk', 'studio-product', 'coastal-sunset', 'night-market',
  'window-portrait', 'garden-detail', 'snow-landscape', 'mixed-light-room',
] as const);

export type CreativePlannerBenchmarkCaseId = typeof CREATIVE_PLANNER_BENCHMARK_CASE_IDS[number];
export interface CreativePlannerBenchmarkReview {
  readonly reviewerId: string;
  readonly goalFidelity: boolean;
  readonly meaningfulDistinctness: boolean;
  readonly correctionSucceeded: boolean;
  readonly preferredToPreset: boolean;
}
export interface CreativePlannerBenchmarkCase {
  readonly caseId: CreativePlannerBenchmarkCaseId;
  readonly provenance: 'controlled-replay' | 'recorded-model-output';
  readonly responseDigest: string | null;
  readonly candidateDigests: readonly string[];
  readonly correctedCandidateDigest: string | null;
  readonly pinProof: 'pass' | 'fail' | 'unverifiable';
  readonly unauthorizedEgress: boolean | null;
  readonly severeTechnicalDefect: boolean | null;
  readonly reviews: readonly CreativePlannerBenchmarkReview[];
}
export interface CreativePlannerBenchmarkReport {
  readonly status: 'invalid-evidence' | 'replay-only' | 'evidence-incomplete' | 'needs-work' | 'recorded-rubric-passed';
  readonly expectedCases: number;
  readonly recordedCases: number;
  readonly successfulCases: number;
  readonly reviewedCases: number;
  readonly preferredToPresetCases: number;
  readonly disagreementCases: number;
  readonly missingCaseIds: readonly CreativePlannerBenchmarkCaseId[];
  /** A replay or a claimed provenance field cannot establish real model quality. */
  readonly liveQualityVerified: false;
}

const DIGEST = /^[a-f0-9]{64}$/;
const CASE_KEYS = ['caseId', 'provenance', 'responseDigest', 'candidateDigests', 'correctedCandidateDigest', 'pinProof', 'unauthorizedEgress', 'severeTechnicalDefect', 'reviews'];
const REVIEW_KEYS = ['reviewerId', 'goalFidelity', 'meaningfulDistinctness', 'correctionSucceeded', 'preferredToPreset'];
const validDigest = (value: unknown): value is string => typeof value === 'string' && DIGEST.test(value);
const nullableBoolean = (value: unknown): value is boolean | null => value === null || typeof value === 'boolean';

export function parseCreativePlannerBenchmarkCase(value: unknown): CreativePlannerBenchmarkCase | null {
  try {
    if (!isExactDataRecord(value) || Object.keys(value).length !== CASE_KEYS.length || CASE_KEYS.some((key) => !Object.prototype.hasOwnProperty.call(value, key))) return null;
    if (!CREATIVE_PLANNER_BENCHMARK_CASE_IDS.some((id) => id === value.caseId)
      || typeof value.provenance !== 'string' || !['controlled-replay', 'recorded-model-output'].includes(value.provenance)
      || !(value.responseDigest === null || validDigest(value.responseDigest))
      || !(value.correctedCandidateDigest === null || validDigest(value.correctedCandidateDigest))
      || !Array.isArray(value.candidateDigests) || value.candidateDigests.length > 3
      || !Array.from(value.candidateDigests).every(validDigest)
      || typeof value.pinProof !== 'string' || !['pass', 'fail', 'unverifiable'].includes(value.pinProof)
      || !nullableBoolean(value.unauthorizedEgress) || !nullableBoolean(value.severeTechnicalDefect)
      || !Array.isArray(value.reviews) || value.reviews.length > 8) return null;
    const reviews: CreativePlannerBenchmarkReview[] = [];
    for (const review of value.reviews) {
      if (!isExactDataRecord(review) || Object.keys(review).length !== REVIEW_KEYS.length || REVIEW_KEYS.some((key) => !Object.prototype.hasOwnProperty.call(review, key))
        || typeof review.reviewerId !== 'string' || !/^[a-z0-9-]{1,48}$/.test(review.reviewerId)
        || typeof review.goalFidelity !== 'boolean' || typeof review.meaningfulDistinctness !== 'boolean'
        || typeof review.correctionSucceeded !== 'boolean' || typeof review.preferredToPreset !== 'boolean'
        || reviews.some((prior) => prior.reviewerId === review.reviewerId)) return null;
      reviews.push(Object.freeze({ reviewerId: review.reviewerId, goalFidelity: review.goalFidelity, meaningfulDistinctness: review.meaningfulDistinctness, correctionSucceeded: review.correctionSucceeded, preferredToPreset: review.preferredToPreset }));
    }
    return Object.freeze({ caseId: value.caseId as CreativePlannerBenchmarkCaseId, provenance: value.provenance as CreativePlannerBenchmarkCase['provenance'], responseDigest: value.responseDigest, candidateDigests: Object.freeze([...value.candidateDigests]), correctedCandidateDigest: value.correctedCandidateDigest, pinProof: value.pinProof as CreativePlannerBenchmarkCase['pinProof'], unauthorizedEgress: value.unauthorizedEgress, severeTechnicalDefect: value.severeTechnicalDefect, reviews: Object.freeze(reviews) });
  } catch { return null; }
}

export function evaluateCreativePlannerBenchmark(input: unknown): CreativePlannerBenchmarkReport {
  const parsed = Array.isArray(input) && input.length <= CREATIVE_PLANNER_BENCHMARK_CASE_IDS.length ? Array.from(input, parseCreativePlannerBenchmarkCase) : null;
  const invalid = parsed === null || parsed.some((item) => item === null) || new Set(parsed?.map((item) => item?.caseId)).size !== parsed?.length;
  const cases = invalid ? [] : parsed as CreativePlannerBenchmarkCase[];
  const recorded = cases.filter((item) => item.provenance === 'recorded-model-output');
  const missingCaseIds = CREATIVE_PLANNER_BENCHMARK_CASE_IDS.filter((id) => !recorded.some((item) => item.caseId === id));
  const complete = (item: CreativePlannerBenchmarkCase): boolean => item.responseDigest !== null && item.candidateDigests.length >= 2 && new Set(item.candidateDigests).size === item.candidateDigests.length && item.correctedCandidateDigest !== null && !item.candidateDigests.includes(item.correctedCandidateDigest) && item.reviews.length >= 2 && item.pinProof !== 'unverifiable' && item.unauthorizedEgress !== null && item.severeTechnicalDefect !== null;
  const success = (item: CreativePlannerBenchmarkCase): boolean => complete(item) && item.pinProof === 'pass' && item.unauthorizedEgress === false && item.severeTechnicalDefect === false && item.reviews.every((review) => review.goalFidelity && review.meaningfulDistinctness && review.correctionSucceeded);
  const safetyFailure = recorded.some((item) => item.pinProof === 'fail' || item.unauthorizedEgress === true || item.severeTechnicalDefect === true);
  const successfulCases = recorded.filter(success).length;
  const incomplete = missingCaseIds.length > 0 || recorded.some((item) => !complete(item));
  const status = invalid ? 'invalid-evidence' : recorded.length === 0 && cases.length > 0 ? 'replay-only' : safetyFailure ? 'needs-work' : incomplete ? 'evidence-incomplete' : successfulCases >= 10 ? 'recorded-rubric-passed' : 'needs-work';
  return Object.freeze({ status, expectedCases: CREATIVE_PLANNER_BENCHMARK_CASE_IDS.length, recordedCases: recorded.length, successfulCases, reviewedCases: recorded.filter((item) => item.reviews.length >= 2).length, preferredToPresetCases: recorded.filter((item) => item.reviews.length >= 2 && item.reviews.every((review) => review.preferredToPreset)).length, disagreementCases: recorded.filter((item) => item.reviews.some((review) => item.reviews.some((other) => review.goalFidelity !== other.goalFidelity || review.meaningfulDistinctness !== other.meaningfulDistinctness || review.correctionSucceeded !== other.correctionSucceeded || review.preferredToPreset !== other.preferredToPreset))).length, missingCaseIds: Object.freeze(missingCaseIds), liveQualityVerified: false });
}
