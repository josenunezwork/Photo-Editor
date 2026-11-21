import { countMultiPlanPaidBranches } from '@/lib/automation/generalImage/multiPlanPolicy';
import {
  GENERAL_IMAGE_MULTI_PLAN_LIMITS,
  type GeneralImageBatchCandidateFinding,
  type GeneralImageBatchCritiqueProposal,
  type GeneralImageMultiPlanBranch,
  type GeneralImageMultiPlanLabel,
} from '@/lib/automation/generalImage/multiPlanTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityEvidence } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';

export interface MultiPlanPaidAllowanceInput {
  readonly plans: readonly GeneralImageMultiPlanBranch[];
  readonly imageServicesAllowed: boolean;
  readonly imageServiceCapacity: boolean;
  readonly imageServiceBlocked: boolean;
  readonly serviceCeilingMicros: number;
  readonly turnPaidImageCalls: number;
  readonly turnPaidImageCallLimit: number;
  readonly taskImageCeilings: number;
  readonly maxImageCostMicros: number;
  readonly assignmentReserved: number;
  readonly assignmentAllowance: number;
}

export type MultiPlanPaidAllowanceResult =
  | Readonly<{ ok: true; paidBranchCount: 0 | 1 }>
  | Readonly<{
      ok: false;
      reason: 'paid-branch-cap' | 'image-service-disabled' | 'call-limit' | 'spending-allowance';
      message: string;
    }>;

/**
 * Fail-closed spending guard for multi-plan rounds:
 * - At most ONE paid image-edit branch per round (never more than single-plan).
 * - Allowed only when image services are enabled, unblocked, inside the per-turn paid-call limit,
 *   and covered by both the task and assignment visible spending allowances.
 */
export function assertMultiPlanPaidAllowance(input: MultiPlanPaidAllowanceInput): MultiPlanPaidAllowanceResult {
  const paidBranches = countMultiPlanPaidBranches(input.plans);
  if (paidBranches > GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPaidImageBranches) {
    return Object.freeze({
      ok: false,
      reason: 'paid-branch-cap' as const,
      message: `A multi-plan round may include at most ${GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPaidImageBranches} paid image-edit branch.`,
    });
  }
  if (paidBranches === 0) {
    return Object.freeze({ ok: true, paidBranchCount: 0 as const });
  }
  if (!input.imageServicesAllowed || !input.imageServiceCapacity || input.imageServiceBlocked || input.serviceCeilingMicros <= 0) {
    return Object.freeze({
      ok: false,
      reason: 'image-service-disabled' as const,
      message: 'Paid image-edit branches are unavailable for this task.',
    });
  }
  if (input.turnPaidImageCalls + paidBranches > input.turnPaidImageCallLimit) {
    return Object.freeze({
      ok: false,
      reason: 'call-limit' as const,
      message: 'The paid image-edit call limit for this turn does not allow another paid branch.',
    });
  }
  const projectedTaskSpend = input.taskImageCeilings + input.serviceCeilingMicros * paidBranches;
  const projectedAssignmentSpend = input.assignmentReserved + input.serviceCeilingMicros * paidBranches;
  if (projectedTaskSpend > input.maxImageCostMicros || projectedAssignmentSpend > input.assignmentAllowance) {
    return Object.freeze({
      ok: false,
      reason: 'spending-allowance' as const,
      message: 'The visible spending limit does not cover the paid image-edit branch.',
    });
  }
  return Object.freeze({ ok: true, paidBranchCount: 1 as const });
}

export interface MultiPlanPaidSettlementFence {
  readonly settled: boolean;
  readonly stopped: boolean;
  readonly runLive: boolean;
  readonly reservationAssignmentId: string | null;
  readonly currentAssignmentId: string | null;
  readonly reservationTaskId: string | null;
  readonly currentTaskId: string | null;
  readonly reservationBranchId: string;
  readonly activeBranchId: string;
}

/**
 * Fences late paid-branch settlement and refunds strictly to the originating task, assignment,
 * run epoch, and branch so a stopped or superseded task can never lower another task's spend
 * or paid-call count.
 */
export function canApplyMultiPlanPaidSettlement(fence: MultiPlanPaidSettlementFence): boolean {
  if (fence.settled || fence.stopped || !fence.runLive) return false;
  if (fence.currentAssignmentId !== fence.reservationAssignmentId) return false;
  if (fence.currentTaskId !== fence.reservationTaskId) return false;
  if (fence.activeBranchId !== fence.reservationBranchId) return false;
  return true;
}

/** Runs async work items with a strict upper bound on simultaneous in-flight executions. */
export async function runBoundedConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const concurrency = Math.max(1, Math.min(limit, items.length || 1));
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const runNext = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current]!, current);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => runNext()));
  return results;
}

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

/**
 * Verifies that a batch-review `inspect` request does not expand inspected candidates beyond
 * the top-2 cap (`GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxCropCandidates`).
 */
export function enforceBatchInspectTop2Cap(
  batchCandidateIds: readonly string[],
  alreadyInspectedIds: ReadonlySet<string>,
  requestedAssetIds: readonly string[],
  maxCropCandidates = GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxCropCandidates,
): Readonly<{ ok: true; nextInspectedIds: readonly string[] }> | Readonly<{ ok: false; message: string }> {
  const known = new Set(batchCandidateIds);
  const next = new Set(alreadyInspectedIds);
  for (const assetId of requestedAssetIds) {
    if (known.has(assetId)) next.add(assetId);
  }
  if (next.size > maxCropCandidates) {
    return Object.freeze({
      ok: false,
      message: `Batch review close-up crops are limited to at most the top ${maxCropCandidates} candidates.`,
    });
  }
  return Object.freeze({ ok: true, nextInspectedIds: Object.freeze([...next]) });
}

/**
 * Enforces the top-2 crop cap against the final batch ranking: every candidate for which
 * close-up crops were requested MUST appear within the critic's final top-2 shortlist
 * (`ranking.slice(0, maxCropCandidates)`).
 */
export function verifyBatchInspectedWithinTopRanking(
  batchCandidates: readonly Readonly<{ label: GeneralImageMultiPlanLabel; candidateId: string }>[],
  inspectedCandidateIds: readonly string[],
  ranking: readonly GeneralImageMultiPlanLabel[],
  maxCropCandidates = GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxCropCandidates,
): Readonly<{ ok: true }> | Readonly<{ ok: false; offendingCandidateIds: readonly string[]; message: string }> {
  if (inspectedCandidateIds.length === 0) return Object.freeze({ ok: true });
  if (inspectedCandidateIds.length > maxCropCandidates) {
    return Object.freeze({
      ok: false,
      offendingCandidateIds: Object.freeze([...inspectedCandidateIds]),
      message: `Batch review inspected ${inspectedCandidateIds.length} candidates, exceeding the top-${maxCropCandidates} crop cap.`,
    });
  }
  const topLabels = new Set(ranking.slice(0, maxCropCandidates));
  const idToLabel = new Map(batchCandidates.map(entry => [entry.candidateId, entry.label]));
  const offending = inspectedCandidateIds.filter(cid => {
    const label = idToLabel.get(cid);
    return !label || !topLabels.has(label);
  });
  if (offending.length > 0) {
    return Object.freeze({
      ok: false,
      offendingCandidateIds: Object.freeze(offending),
      message: `Batch review close-up crops were requested for candidate(s) outside the final top-${maxCropCandidates} ranking (${offending.join(', ')}).`,
    });
  }
  return Object.freeze({ ok: true });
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
