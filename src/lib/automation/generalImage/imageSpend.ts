import { formatGeneralImageMoney } from './money';
import type { GeneralImageImageReceipt, GeneralImageStopSettlement } from './types';

/** Receipts retain microdollars; rounding to cents would hide small real charges and overages. */
export function generalImageSpendMoney(micros: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(micros / 1_000_000);
}

function formatStopSettlementTimeout(timeoutMs: number): string {
  const clamped = Math.max(1, Math.round(timeoutMs));
  if (clamped < 1_000) return `${clamped}ms`;
  const seconds = clamped / 1_000;
  return Number.isInteger(seconds) ? `${seconds}s` : `${seconds.toFixed(1)}s`;
}

export function generalImageStopSettlementCopy(settlement: GeneralImageStopSettlement): string {
  switch (settlement.status) {
    case 'settling':
      return `Stopped. Checking the cost of the image that was in progress (${formatGeneralImageMoney(settlement.heldMicros)} held temporarily; released if no reply within ${formatStopSettlementTimeout(settlement.timeoutMs)})…`;
    case 'settled':
      return `Stopped. ${formatGeneralImageMoney(settlement.spentMicros)} spent on the image that was in progress; nothing else is held.`;
    case 'settled-cap':
      return `Stopped. ${formatGeneralImageMoney(settlement.spentMicros)} charged for the image that was in progress because the service did not report usage; nothing else is held.`;
    case 'released-not-sent':
      return settlement.totalSpentMicros > 0
        ? `Stopped. ${formatGeneralImageMoney(settlement.totalSpentMicros)} spent earlier; nothing else is held.`
        : 'Stopped. Nothing was sent; nothing is held.';
    case 'released-timeout':
      return `Stopped. The image service did not reply within ${formatStopSettlementTimeout(settlement.timeoutMs)}; the ${formatGeneralImageMoney(settlement.releasedMicros)} hold was released and nothing else is held.`;
    case 'idle':
      return settlement.totalSpentMicros > 0
        ? `Stopped. ${formatGeneralImageMoney(settlement.totalSpentMicros)} spent; nothing is held.`
        : 'Stopped. Nothing was spent; nothing is held.';
  }
}

export function generalImageSpendCopy(receipt: GeneralImageImageReceipt): string {
  const amount = generalImageSpendMoney(receipt.chargedMicros);
  const cost = receipt.costStatus === 'actual' || receipt.costStatus === 'reported'
    ? `${amount} spent.`
    : receipt.usageStatus === 'unavailable'
      ? `${amount} reserved; this provider does not report usage for calculating the final charge.`
      : `${amount} reserved; provider usage is missing or malformed, so the reservation is retained.`;
  const usage = receipt.usage;
  const counts = usage ? ` Provider request usage: ${usage.textInputTokens} text input, ${usage.imageInputTokens} image input, ${usage.cachedTextInputTokens} cached text, ${usage.cachedImageInputTokens} cached image, ${usage.imageOutputTokens} image output tokens.` : '';
  const over = receipt.reservedMicros !== undefined ? receipt.chargedMicros - receipt.reservedMicros : 0;
  return `${cost}${counts}${over > 0 ? ` The provider charged ${generalImageSpendMoney(over)} more than your ${generalImageSpendMoney(receipt.reservedMicros!)} cap. Further paid images are stopped for this run.` : ''}`;
}
