import type { GeneralImageCandidate, GeneralImageVerifiedFacts } from '@/lib/automation/generalImage/types';
import type { GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';

/** Time a final critic verdict plus delivery needs; inside it no new candidate starts. */
export const GENERAL_IMAGE_DEADLINE_RESERVE_MS = 250_000;
export const GENERAL_IMAGE_DEADLINE_RESERVE_COPY = Object.freeze({
  accepted: 'Little task time remains, so the accepted result is delivered instead of starting another attempt.',
  minor: 'Little task time remains, so the reviewed result with only minor open findings is delivered instead of starting another attempt.',
  none: 'Little task time remains and no reviewed result is ready to deliver, so no further attempt was started.',
});
/** Copy for delivery that the model-call budget or the planner, not the clock, brought about; the runner mirrors these strings byte for byte. */
export const GENERAL_IMAGE_BUDGET_DELIVERY_COPY = Object.freeze({ accepted: 'The task model-call budget is nearly spent, so the accepted result is delivered instead of starting another attempt.', minor: 'The task ended before an accepted result, so the reviewed result with only minor open findings is delivered.' });
/** Model calls one more cycle needs at the least: a planner call plus a two-call review. Below it a deliverable result is delivered. */
export const GENERAL_IMAGE_BUDGET_DELIVERY_CALLS = 3;
export const generalImageWithinDeadlineReserve = (deadline: number, now: number): boolean => deadline - now < GENERAL_IMAGE_DEADLINE_RESERVE_MS;
/** Cycle length (plan, attempt, review) assumed before two cycles have been timed. */
const DEFAULT_CYCLE_MS = 240_000;
/**
 * The median of two to four measured cycle times, so one hung cycle does not pre-empt the rest of the task (s06 W17: 126, 415, 134 s),
 * then p75 from five samples on, so one fast cycle does not admit an attempt that cannot finish.
 */
export function generalImageCycleEstimate(samplesMs: readonly number[]): number {
  if (samplesMs.length < 2) return DEFAULT_CYCLE_MS;
  const sorted = [...samplesMs].sort((a, b) => a - b);
  if (sorted.length >= 5) return sorted[Math.ceil(sorted.length * 0.75) - 1]!;
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}
export const generalImageCycleFits = (deadline: number, now: number, cycleMs: number): boolean => deadline - now >= GENERAL_IMAGE_DEADLINE_RESERVE_MS + cycleMs;

type MinorDeliveryScore = readonly [failedFact: number, regressed: number, introduced: number, open: number, area: number];
/** Verified facts and preservation are read defensively; candidates recorded before either field existed simply pass. */
function minorDeliveryScore(candidate: GeneralImageCandidate, open: readonly GeneralImageQualityFinding[]): MinorDeliveryScore {
  const facts = candidate.verifiedFacts as Partial<GeneralImageVerifiedFacts> | undefined;
  const failedFact = facts?.dimensionsMatchSource === false || facts?.sourceAlphaPreserved === false || facts?.outsidePermissionPreserved === false;
  const loose = candidate as { readonly preservation?: unknown; readonly regressedFromParent?: unknown };
  const preservation = typeof loose.preservation === 'object' && loose.preservation !== null ? (loose.preservation as { result?: unknown }).result : loose.preservation;
  const regressed = preservation === 'regressed' || loose.regressedFromParent === true;
  const area = open.reduce((sum, { bbox }) => sum + (Number.isFinite(bbox.width * bbox.height) ? bbox.width * bbox.height : 1), 0);
  return [failedFact ? 1 : 0, regressed ? 1 : 0, open.filter(finding => finding.origin === 'introduced').length, open.length, area];
}
const scoreAtMost = (left: MinorDeliveryScore, right: MinorDeliveryScore) => { const index = left.findIndex((value, i) => value !== right[i]); return index < 0 || left[index]! < right[index]!; };
/**
 * The best current-intent revise verdict whose open localized findings are all minor; rejected or unlocalized verdicts never qualify.
 * A later repair is not assumed better: fewer failed facts, regressions, introduced findings, findings and finding area win, and only a
 * full tie goes to the later review, which saw prior-finding crops and is at least as strict.
 * An uncertain verdict (kept as `unreviewed`, its retained review context bound to this intent) with no open finding ranks after every
 * minor-only revise verdict.
 */
export function generalImageMinorFindingDelivery(candidates: readonly GeneralImageCandidate[], intentRevision: number): GeneralImageCandidate | null {
  let best: Readonly<{ candidate: GeneralImageCandidate; score: MinorDeliveryScore }> | null = null;
  let uncertain: Readonly<{ candidate: GeneralImageCandidate; score: MinorDeliveryScore }> | null = null;
  for (const candidate of candidates) {
    if (candidate.hardChecks !== 'passed' || !candidate.qualityEvidence) continue;
    const open = candidate.qualityEvidence.findings.filter(finding => finding.disposition !== 'nonissue' && finding.severity !== 'none');
    if (candidate.review === 'unreviewed' && candidate.qualityReviewContext?.intentEpoch === intentRevision && open.length === 0) {
      const score = minorDeliveryScore(candidate, open);
      if (!uncertain || scoreAtMost(score, uncertain.score)) uncertain = { candidate, score };
      continue;
    }
    if (candidate.review !== 'revise' || candidate.reviewRevision !== intentRevision) continue;
    if (open.length === 0 || !open.every(finding => finding.severity === 'minor')) continue;
    const score = minorDeliveryScore(candidate, open);
    if (!best || scoreAtMost(score, best.score)) best = { candidate, score };
  }
  return best?.candidate ?? uncertain?.candidate ?? null;
}
