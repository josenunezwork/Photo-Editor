/** The facts one group approval is tied to, read from what the set's own engine prompt would show. */
import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';
import type { GroupApprovalRefusal, GroupEngineFactsV1 } from '@/lib/automation/project/groupEngine';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';

export interface GroupEngineFactsInput {
  readonly plan: { readonly projectId: string; readonly jobId: string; readonly words: string };
  readonly members: readonly { readonly refId: string; readonly headKey: string }[];
  readonly engineCost: AskSetEngineCostSummary | null | undefined;
}

/** Which of the receiver, the limit or the connection's consent key is missing; null when all three are there. */
export function missingGroupEngineFact(engineCost: AskSetEngineCostSummary | null | undefined): GroupApprovalRefusal | null {
  if (!engineCost?.recipients?.trim()) return 'no-recipient';
  if (engineCost.spendingLimitMicros === null) return 'no-limit';
  if (!engineCost.consentKey?.trim()) return 'no-consent-key';
  return null;
}

/** Null when the receiver, the limit or the consent key is missing: nothing can be approved without all three. */
export function groupEngineFacts(input: GroupEngineFactsInput): GroupEngineFactsV1 | null {
  return missingGroupEngineFact(input.engineCost) === null ? groupEngineFactsAsShown(input) : null;
}

/**
 * The facts as they are now, a missing one as empty or 0. Only for comparing against an approval already given
 * (`approvalStillHolds` then names what went missing); never for making one.
 */
export function groupEngineFactsAsShown(input: GroupEngineFactsInput): GroupEngineFactsV1 {
  const cost = input.engineCost;
  return {
    projectId: input.plan.projectId,
    jobId: input.plan.jobId,
    words: input.plan.words,
    members: input.members.map(member => ({ refId: member.refId, headKey: member.headKey })),
    recipients: cost?.recipients ?? '',
    sharePreviews: cost?.sharePreviews === true,
    wholePhotos: cost?.imageServiceEnabled === true,
    limitMicros: cost?.spendingLimitMicros ?? 0,
    consentKey: cost?.consentKey ?? '',
  };
}

/**
 * The most the group can still cost: the set's spending limit, or what is left of it on the set's assignment when
 * the ledger is known. Not the per-photo estimate, which is no ceiling.
 */
export function mostMicros(limitMicros: number | null, spend: GeneralImageSpendLedgerSnapshot | null | undefined): number | null {
  if (limitMicros === null) return null;
  if (!spend) return limitMicros;
  return Math.max(0, Math.min(limitMicros, spend.remainingMicros));
}
