import { countNoun } from '@/lib/shell/copyFormat';
import { AGY_PLAN_REQUEST, isAgyPlanReceipt } from '@/lib/shell/agyPlan';
import { formatGeneralImageMoney } from './money';
import type { GeneralImageImageReceipt, GeneralImageStopSettlement, GeneralImageUpstreamFailureReason } from './types';

/** Formats a bounded upstream failure reason into one concise line for receipts, journals, and planner feedback. */
export function formatGeneralImageUpstreamFailure(failure: GeneralImageUpstreamFailureReason): string {
  const parts: string[] = [];
  if (failure.httpStatus !== undefined) parts.push(`HTTP ${String(failure.httpStatus)}`);
  if (failure.finishReason) parts.push(`finishReason=${failure.finishReason}`);
  if (failure.blockReason) parts.push(`blockReason=${failure.blockReason}`);
  if (failure.message) parts.push(`message="${failure.message}"`);
  return parts.join(', ');
}

/** Single money formatter shared across receipts, stop summaries, and allowance disclosures. */
export function generalImageSpendMoney(micros: number): string {
  return formatGeneralImageMoney(micros);
}

export function generalImageOverageCopy(reportedMicros: number, heldMicros: number): string {
  return `The service reported ${formatGeneralImageMoney(reportedMicros)} for a ${formatGeneralImageMoney(heldMicros)} hold.`;
}

export function generalImageUnconfirmedHoldCopy(unconfirmedMicros: number, count = 1): string {
  const subject = count > 1 ? countNoun(count, 'image') : 'an image';
  return `${formatGeneralImageMoney(unconfirmedMicros)} is counted for ${subject} the service has not confirmed.`;
}

function stoppedSubject(count = 1): string {
  return count > 1 ? `the ${String(count)} stopped images` : 'the stopped image';
}

function openBalanceClause(heldMicros: number, unconfirmedMicros: number, unconfirmedCount = 1): string {
  if (heldMicros > 0 && unconfirmedMicros > 0) {
    return `${formatGeneralImageMoney(heldMicros)} is still held and ${formatGeneralImageMoney(unconfirmedMicros)} is counted for ${unconfirmedCount > 1 ? countNoun(unconfirmedCount, 'image') : 'an image'} the service has not confirmed`;
  }
  if (heldMicros > 0) return `${formatGeneralImageMoney(heldMicros)} is still held`;
  if (unconfirmedMicros > 0) {
    return `${formatGeneralImageMoney(unconfirmedMicros)} is counted for ${unconfirmedCount > 1 ? countNoun(unconfirmedCount, 'image') : 'an image'} the service has not confirmed`;
  }
  return 'nothing is held';
}

/**
 * One sentence summarizing spend and open holds after Stop, without repeating the "Stopped" heading.
 * Preserves the "estimated" label across every terminal and stopped rendering whenever any settled charge was estimated.
 * `agyPlan`: the request used the person's Antigravity (`usedAgyPlan`), whose charges, if any, the app cannot see.
 */
export function generalImageStopSettlementCopy(settlement: GeneralImageStopSettlement, agyPlan = false): string {
  if (!agyPlan) return pricedStopSettlementCopy(settlement);
  if (settlement.totalSpentMicros > 0) return `${pricedStopSettlementCopy(settlement)} ${AGY_PLAN_REQUEST}`;
  const count = settlement.stoppedCallCount ?? 1, subject = stoppedSubject(count), verb = count > 1 ? 'were' : 'was';
  const state = settlement.status === 'settling' ? `Still confirming ${subject}. `
    : settlement.status === 'unconfirmed' ? `Google has not confirmed ${subject}. `
      : settlement.status === 'released-not-sent' ? `${subject.charAt(0).toUpperCase()}${subject.slice(1)} ${verb} not sent. ` : '';
  return state + AGY_PLAN_REQUEST;
}
function pricedStopSettlementCopy(settlement: GeneralImageStopSettlement): string {
  const count = settlement.stoppedCallCount ?? 1;
  const subject = stoppedSubject(count);
  const total = formatGeneralImageMoney(settlement.totalSpentMicros);
  const stopped = formatGeneralImageMoney(settlement.stoppedCallMicros);
  const totalEstimated = Boolean(settlement.estimated || settlement.status === 'settled-estimated');
  const stoppedEstimated = settlement.stoppedCallEstimated !== undefined
    ? settlement.stoppedCallEstimated
    : (settlement.status === 'settled-estimated' || Boolean(settlement.estimated));
  const spentWord = totalEstimated ? 'estimated' : 'spent';
  const openClause = openBalanceClause(settlement.heldMicros, settlement.unconfirmedMicros, count);
  const overageSuffix = settlement.overage
    ? ` ${generalImageOverageCopy(settlement.overage.reportedMicros, settlement.overage.heldMicros)}`
    : '';
  const sentSuffix = settlement.sentCount !== undefined
    && settlement.requestedCount !== undefined
    && settlement.sentCount < settlement.requestedCount
    ? ` ${String(settlement.sentCount)} of ${countNoun(settlement.requestedCount, 'image')} ${settlement.sentCount === 1 ? 'was' : 'were'} sent.`
    : '';
  switch (settlement.status) {
    case 'settling': {
      const unconfirmedTail = settlement.unconfirmedMicros > 0
        ? `; ${formatGeneralImageMoney(settlement.unconfirmedMicros)} is counted as unconfirmed`
        : '';
      return settlement.totalSpentMicros > 0
        ? `${total} ${spentWord} on this request so far; still confirming ${subject} (${formatGeneralImageMoney(settlement.heldMicros)} held${unconfirmedTail}).`
        : `Nothing spent yet; still confirming ${subject} (${formatGeneralImageMoney(settlement.heldMicros)} held${unconfirmedTail}).`;
    }
    case 'settled':
    case 'settled-estimated': {
      const earlier = settlement.totalSpentMicros > settlement.stoppedCallMicros;
      if (earlier) {
        const stoppedPart = stoppedEstimated
          ? `${stopped} estimated for ${subject}, as the service did not report usage`
          : `${stopped} for ${subject}`;
        return `${total} ${spentWord} on this request (${stoppedPart}); ${openClause}.${sentSuffix}${overageSuffix}`;
      }
      const singleEstimated = stoppedEstimated || totalEstimated;
      const body = singleEstimated
        ? `${total} estimated on this request for ${subject} (the service did not report usage); ${openClause}.`
        : `${total} spent on this request for ${subject}; ${openClause}.`;
      return `${body}${sentSuffix}${overageSuffix}`;
    }
    case 'unconfirmed': {
      const unconfirmedSentence = generalImageUnconfirmedHoldCopy(settlement.unconfirmedMicros, count);
      const heldTail = settlement.heldMicros > 0 ? ` ${formatGeneralImageMoney(settlement.heldMicros)} is still held.` : '';
      return settlement.totalSpentMicros > 0
        ? `${total} ${spentWord} on this request; ${unconfirmedSentence}${heldTail}${sentSuffix}${overageSuffix}`
        : `Nothing confirmed spent; ${unconfirmedSentence}${heldTail}${sentSuffix}${overageSuffix}`;
    }
    case 'released-not-sent':
      return settlement.totalSpentMicros > 0
        ? `${total} ${spentWord} on this request; ${subject} was not sent and ${openClause}.${sentSuffix}${overageSuffix}`
        : `Nothing was sent on this request; ${openClause}.${sentSuffix}${overageSuffix}`;
    case 'idle':
      if (settlement.unconfirmedMicros > 0) {
        const unconfirmedSentence = generalImageUnconfirmedHoldCopy(settlement.unconfirmedMicros, count);
        return settlement.totalSpentMicros > 0
          ? `${total} ${spentWord} on this request; ${unconfirmedSentence}${sentSuffix}${overageSuffix}`
          : `${unconfirmedSentence}${sentSuffix}${overageSuffix}`;
      }
      if (settlement.heldMicros > 0) {
        return settlement.totalSpentMicros > 0
          ? `${total} ${spentWord} on this request; ${formatGeneralImageMoney(settlement.heldMicros)} is still held.${sentSuffix}${overageSuffix}`
          : `${formatGeneralImageMoney(settlement.heldMicros)} is still held.${sentSuffix}${overageSuffix}`;
      }
      return settlement.totalSpentMicros > 0
        ? `${total} ${spentWord} on this request; nothing is held.${sentSuffix}${overageSuffix}`
        : `Nothing was spent on this request; nothing is held.${sentSuffix}${overageSuffix}`;
  }
}

/** One line per receipt; the Antigravity line is the same for every call, so it is said once. */
export function generalImageReceiptLines(receipts: readonly GeneralImageImageReceipt[] | undefined): readonly string[] {
  const lines = (receipts ?? []).map(generalImageSpendCopy);
  return lines.filter((line, index) => line !== AGY_PLAN_REQUEST || lines.indexOf(line) === index);
}

export function generalImageSpendCopy(receipt: GeneralImageImageReceipt): string {
  if (isAgyPlanReceipt(receipt)) return AGY_PLAN_REQUEST;
  const amount = generalImageSpendMoney(receipt.chargedMicros);
  const cost = receipt.usageStatus === 'not-billed-provider-docs'
    ? `${amount} — not billed (provider documentation).`
    : receipt.usageStatus === 'no-charge-reported'
      ? 'The image call failed and the provider reported no usable charge.'
      : receipt.usageStatus === 'estimated-failed-no-image'
        ? `${amount} estimated; the image call failed with no image or usage.`
        : receipt.costStatus === 'actual' || receipt.costStatus === 'reported'
        ? `${amount} spent.`
        : receipt.usageStatus === 'unavailable'
          ? `${amount} estimated; this service does not report usage.`
          : `${amount} estimated; the service did not report usage.`;
  const usage = receipt.usage;
  const counts = usage ? ` Provider request usage: ${usage.textInputTokens} text input, ${usage.imageInputTokens} image input, ${usage.cachedTextInputTokens} cached text, ${usage.cachedImageInputTokens} cached image, ${usage.imageOutputTokens} image output tokens.` : '';
  const upstream = receipt.usageStatus === 'not-billed-provider-docs' && receipt.upstreamFailure
    ? ` Upstream reason: ${formatGeneralImageUpstreamFailure(receipt.upstreamFailure)}.`
    : '';
  const over = receipt.reservedMicros !== undefined ? receipt.chargedMicros - receipt.reservedMicros : 0;
  return `${cost}${upstream}${counts}${over > 0 ? ` ${generalImageOverageCopy(receipt.chargedMicros, receipt.reservedMicros!)} That is more than your ${generalImageSpendMoney(receipt.reservedMicros!)} limit; further paid images are stopped for this request.` : ''}`;
}
