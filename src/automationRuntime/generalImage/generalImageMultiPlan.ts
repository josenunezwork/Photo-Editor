import {
  type GeneralImageBatchCandidateFinding,
  type GeneralImageBatchCritiqueProposal,
  type GeneralImageMultiPlanLabel,
} from '@/lib/automation/generalImage/multiPlanTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityEvidence } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageCandidate, GeneralImageProposal } from '@/lib/automation/generalImage/types';

/**
 * Projects a candidate's per-branch findings from a single-sheet `batch-critique` into
 * canonical `GeneralImageQualityEvidence` so ledger, running-best, finding-mask, and
 * complementary-merge logic all operate uniformly across winner and non-winner branches.
 */
export function buildBatchQualityEvidenceForCandidate(
  findings: readonly GeneralImageBatchCandidateFinding[],
  viewSetDigest: string,
): GeneralImageQualityEvidence {
  return Object.freeze({
    version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
    viewSetDigest,
    findings: Object.freeze(findings.map(finding => Object.freeze({
      requirementId: finding.requirementId,
      viewIds: Object.freeze(['quality-view-0', 'quality-view-1'] as const),
      bbox: finding.bbox,
      category: finding.category,
      sourceObservation: finding.sourceObservation,
      candidateObservation: finding.candidateObservation,
      origin: finding.origin,
      disposition: finding.disposition,
      severity: finding.severity,
      confidence: finding.confidence,
      suggestedIntervention: finding.suggestedIntervention,
    }))),
  });
}

export interface BatchWinnerSelection {
  readonly winnerLabel: GeneralImageMultiPlanLabel;
  readonly winnerCandidate: GeneralImageCandidate;
  readonly winnerReview: GeneralImageBatchCritiqueProposal['candidates'][number];
  readonly gateDemotedLabels: readonly GeneralImageMultiPlanLabel[];
}

/**
 * Picks the highest-ranked branch candidate from a `batch-critique` that passes hard checks
 * and the delivery gate; returns `null` when every candidate fails so no failed candidate
 * is ever promoted, selected, or treated as a winner.
 */
export function pickGatePassingBatchWinner(
  critique: GeneralImageBatchCritiqueProposal,
  labelToCandidate: ReadonlyMap<GeneralImageMultiPlanLabel, GeneralImageCandidate>,
  gatePassed: (candidate: GeneralImageCandidate) => boolean,
): BatchWinnerSelection | null {
  const reviewByLabel = new Map(critique.candidates.map(entry => [entry.label, entry]));
  const gateDemotedLabels: GeneralImageMultiPlanLabel[] = [];
  for (const label of critique.ranking) {
    const candidate = labelToCandidate.get(label);
    const review = reviewByLabel.get(label);
    if (!candidate || !review) continue;
    if (candidate.hardChecks === 'passed' && gatePassed(candidate)) {
      return Object.freeze({
        winnerLabel: label,
        winnerCandidate: candidate,
        winnerReview: review,
        gateDemotedLabels: Object.freeze(gateDemotedLabels),
      });
    }
    gateDemotedLabels.push(label);
  }
  return null;
}

/** All evidence for ending work is from this candidate and this critic turn. */
export const GENERAL_IMAGE_CONFIDENT_DONE = (
  candidate: GeneralImageCandidate,
  gatePassed: boolean,
  critique: Extract<GeneralImageProposal, { kind: 'critique' }>,
  requiredInspectionPairs: number,
  allRequirementsMet: boolean,
): boolean => {
  const facts = candidate.verifiedFacts;
  return candidate.hardChecks === 'passed'
    && gatePassed
    && critique.verdict === 'accept'
    && critique.issues.length === 0
    && !critique.unmetRequirementIds?.length
    && allRequirementsMet
    && !critique.qualityEvidence?.findings.some(finding => finding.disposition !== 'nonissue'
      && (finding.severity === 'major' || finding.severity === 'critical'))
    && facts?.dimensionsMatchSource === true
    && facts.sourceAlphaPreserved
    && (!facts.permissionMaskPresent || facts.outsidePermissionPreserved === true)
    && requiredInspectionPairs > 0
    && critique.branchCheck?.confidence === 'high'
    && critique.branchCheck.cropObservations.length === requiredInspectionPairs
    && critique.branchCheck.cropObservations.every(observation => observation.trim().length > 0);
};
