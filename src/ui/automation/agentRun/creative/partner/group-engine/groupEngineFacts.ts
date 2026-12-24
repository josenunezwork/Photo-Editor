/** The facts one group approval is tied to, read from what the set's own engine prompt would show. */
import { effectiveSpendCallChargedMicros } from '@/lib/automation/generalImage/spendLedgerProtocol';
import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';
import type { GroupApprovalRefusal, GroupEngineCorrectionView, GroupEngineFactsV1 } from '@/lib/automation/project/groupEngine';
import type { AskSetEngineSpend } from '@/ui/automation/agentRun/creative/partner/askSetEngineAllowance';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetEngineResult } from '@/ui/automation/agentRun/creative/partner/askSetTypes';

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

/** What is left of the limit for one more photo; null once the holds its calls take first are not covered by it. */
export function leftForOnePhoto(spend: AskSetEngineSpend | null | undefined, engineCost: AskSetEngineCostSummary | null | undefined): number | null {
  const hold = spend?.photoHold;
  const covered = !spend || (!spend.blocked && (!hold || (spend.remainingMicros >= hold.totalMicros
    && (spend.remainingModelMicros ?? 0) >= hold.modelMicros && (spend.remainingImageMicros ?? 0) >= hold.imageMicros)));
  const most = mostMicros(engineCost?.spendingLimitMicros ?? null, spend);
  return covered && most !== null && most > 0 ? most : null;
}

/**
 * What correcting one draft would send and cost, or null while its task has not finished a round. `aboutMicros`: what
 * each round of this photo has cost on the set's own record, or the estimate for one photo while that record does not
 * hold all of its calls.
 */
export function correctionOffer(result: AskSetEngineResult | undefined, spend: AskSetEngineSpend | null | undefined,
  engineCost: AskSetEngineCostSummary | null | undefined): Omit<GroupEngineCorrectionView, 'last'> | null {
  if (!result) return null;
  const charged = (spend?.calls ?? []).reduce((sum, call) =>
    call.status === 'settled' && result.taskIds.includes(call.taskId) ? sum + effectiveSpendCallChargedMicros(call) : sum, 0);
  return {
    send: result.correctUntil === null ? 'closed' : 'open',
    aboutMicros: charged > 0 && !spend?.olderCount ? Math.round(charged / result.rounds) : engineCost?.perPhotoCostMicros ?? null,
    mostMicros: leftForOnePhoto(spend, engineCost),
  };
}
