import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';

/** Time a final critic verdict plus delivery needs; inside it no new candidate starts. */
export const GENERAL_IMAGE_DEADLINE_RESERVE_MS = 250_000;
export const GENERAL_IMAGE_DEADLINE_RESERVE_COPY = Object.freeze({
  accepted: 'Little task time remains, so the accepted result is delivered instead of starting another attempt.',
  minor: 'Little task time remains, so the reviewed result with only minor open findings is delivered instead of starting another attempt.',
  none: 'Little task time remains and no reviewed result is ready to deliver, so no further attempt was started.',
});
export const generalImageWithinDeadlineReserve = (deadline: number, now: number): boolean => deadline - now < GENERAL_IMAGE_DEADLINE_RESERVE_MS;
/** The latest current-intent revise verdict whose open localized findings are all minor; rejected or unlocalized verdicts never qualify. */
export function generalImageMinorFindingDelivery(candidates: readonly GeneralImageCandidate[], intentRevision: number): GeneralImageCandidate | null {
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const candidate = candidates[index]!;
    if (candidate.review !== 'revise' || candidate.reviewRevision !== intentRevision || candidate.hardChecks !== 'passed' || !candidate.qualityEvidence) continue;
    const open = candidate.qualityEvidence.findings.filter(finding => finding.disposition !== 'nonissue' && finding.severity !== 'none');
    if (open.length > 0 && open.every(finding => finding.severity === 'minor')) return candidate;
  }
  return null;
}
