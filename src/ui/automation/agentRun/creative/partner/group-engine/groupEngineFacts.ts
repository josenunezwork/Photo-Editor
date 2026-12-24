/** The facts one group approval is tied to, read from what the set's own engine prompt would show. */
import { effectiveSpendCallChargedMicros } from '@/lib/automation/generalImage/spendLedgerProtocol';
import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';
import type { GroupApprovalRefusal, GroupEngineCorrectionView, GroupEngineFactsV1, GroupEngineNothingLeft } from '@/lib/automation/project/groupEngine';
import type { AskSetEngineSpend } from '@/ui/automation/agentRun/creative/partner/askSetEngineAllowance';
import { askSetEngineTerms } from '@/ui/automation/agentRun/creative/partner/askSetEngineConsent';
import { askSetWordsAfter } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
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

/**
 * The record the next send adds to. Other limits confirmed since it was read open another allowance, with nothing on it
 * yet, so what the old one has left never stands for what the next yes can cost. Anything else confirmed since leaves the
 * set on the allowance it has: what is left there is all there is, and one photo holds of it what it holds now.
 */
export function spendInForce(spend: AskSetEngineSpend | null | undefined, engineCost: AskSetEngineCostSummary | null | undefined): AskSetEngineSpend | null {
  if (!spend || spend.consentKey === undefined || spend.consentKey === engineCost?.consentKey) return spend ?? null;
  const was = askSetEngineTerms(spend.consentKey);
  const now = askSetEngineTerms(engineCost?.consentKey ?? '');
  return was && now && was.limits === now.limits ? { ...spend, photoHold: now.photoHold } : null;
}

/** What is left of the limit for one more photo; null once the holds its calls take first are not covered by it. */
export function leftForOnePhoto(recorded: AskSetEngineSpend | null | undefined, engineCost: AskSetEngineCostSummary | null | undefined): number | null {
  const spend = spendInForce(recorded, engineCost);
  const hold = spend?.photoHold;
  const covered = !spend || (!spend.blocked && (!hold || (spend.remainingMicros >= hold.totalMicros
    && (spend.remainingModelMicros ?? 0) >= hold.modelMicros && (spend.remainingImageMicros ?? 0) >= hold.imageMicros)));
  const most = mostMicros(engineCost?.spendingLimitMicros ?? null, spend);
  return covered && most !== null && most > 0 ? most : null;
}

/** Why no photo may be sent for money; null while one may, and while no limit is known (`missingGroupEngineFact` says that). */
export function nothingLeftFor(spend: AskSetEngineSpend | null | undefined, engineCost: AskSetEngineCostSummary | null | undefined): GroupEngineNothingLeft | null {
  if (missingGroupEngineFact(engineCost) !== null || leftForOnePhoto(spend, engineCost) !== null) return null;
  return spendInForce(spend, engineCost)?.blocked ? 'blocked' : 'short';
}

/**
 * What correcting one draft would send and cost, or null while its task has not finished a round. `words` are the ones
 * the person sees sent with theirs. The open task is offered only when telling it more leaves it with exactly those:
 * it keeps every word it was given, so one the person took back would still shape the photo unseen. `aboutMicros`: what
 * each round of this photo has cost on the set's own record, or the estimate for one photo while that record does not
 * hold all of its calls.
 */
export function correctionOffer(result: AskSetEngineResult | undefined, spend: AskSetEngineSpend | null | undefined,
  engineCost: AskSetEngineCostSummary | null | undefined, words = result?.words ?? '', photoChanged = false): Omit<GroupEngineCorrectionView, 'last'> | null {
  if (!result) return null;
  const charged = (spend?.calls ?? []).reduce((sum, call) =>
    call.status === 'settled' && result.taskIds.includes(call.taskId) ? sum + effectiveSpendCallChargedMicros(call) : sum, 0);
  const closedBy = photoChanged ? 'photo' : result.correctUntil === null ? 'time'
    : askSetWordsAfter(result.told, words) !== null ? null : result.told === result.words ? 'words' : 'unchanged';
  return {
    send: closedBy === null ? 'open' : 'closed',
    closedBy,
    answered: result.answered === true,
    aboutMicros: charged > 0 && !spend?.olderCount ? Math.round(charged / result.rounds) : engineCost?.perPhotoCostMicros ?? null,
    mostMicros: leftForOnePhoto(spend, engineCost),
  };
}
