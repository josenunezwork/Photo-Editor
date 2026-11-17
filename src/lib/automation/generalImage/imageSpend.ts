import type { GeneralImageImageReceipt } from './types';

/** Receipts retain microdollars; rounding to cents would hide small real charges and overages. */
export function generalImageSpendMoney(micros: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(micros / 1_000_000);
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
