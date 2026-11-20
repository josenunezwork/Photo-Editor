import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageImageReceipt, GeneralImageUsageStatus } from './types';

const USAGE_STATUSES: readonly GeneralImageUsageStatus[] = ['unavailable', 'estimated-failed-no-image', 'not-billed-provider-docs'];

function isValidUsageStatusForReceipt(
  usageStatus: unknown,
  costStatus: GeneralImageImageReceipt['costStatus'],
  chargedMicros: number,
  hasUsage: boolean,
): usageStatus is GeneralImageUsageStatus {
  if (typeof usageStatus !== 'string' || !(USAGE_STATUSES as readonly string[]).includes(usageStatus) || hasUsage) return false;
  if (usageStatus === 'not-billed-provider-docs') return costStatus === 'reported' && chargedMicros === 0;
  return costStatus === 'upper-bound';
}

/** Spending survives unusable pixels; this parser admits only the receipt, independently of the image. */
export function parseGeneralImageImageReceipt(value: unknown): GeneralImageImageReceipt | null {
  const v = readExactDataRecord(value, { required: ['chargedMicros', 'costStatus'], optional: ['usage', 'reservedMicros', 'usageStatus'] });
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (!v || !count(v.chargedMicros) || (v.costStatus !== 'actual' && v.costStatus !== 'reported' && v.costStatus !== 'upper-bound')) return null;
  if (v.reservedMicros !== undefined && (!count(v.reservedMicros) || v.reservedMicros < 1 || v.reservedMicros > 100_000_000)) return null;
  const costStatus = v.costStatus as GeneralImageImageReceipt['costStatus'];
  if (v.usageStatus !== undefined && !isValidUsageStatusForReceipt(v.usageStatus, costStatus, v.chargedMicros, v.usage !== undefined)) return null;
  const usage = v.usage === undefined ? null : readExactDataRecord(v.usage, { required: ['textInputTokens', 'imageInputTokens', 'cachedTextInputTokens', 'cachedImageInputTokens', 'imageOutputTokens'] });
  if (v.usage !== undefined && (!usage || Object.values(usage).some(n => !count(n)) || Number(usage.cachedTextInputTokens) > Number(usage.textInputTokens) || Number(usage.cachedImageInputTokens) > Number(usage.imageInputTokens))) return null;
  if (costStatus === 'actual' && (!usage || v.reservedMicros === undefined)) return null;
  return { chargedMicros: v.chargedMicros, costStatus, ...(v.reservedMicros === undefined ? {} : { reservedMicros: v.reservedMicros as number }), ...(v.usageStatus !== undefined ? { usageStatus: v.usageStatus as GeneralImageUsageStatus } : {}), ...(usage ? { usage: { textInputTokens: Number(usage.textInputTokens), imageInputTokens: Number(usage.imageInputTokens), cachedTextInputTokens: Number(usage.cachedTextInputTokens), cachedImageInputTokens: Number(usage.cachedImageInputTokens), imageOutputTokens: Number(usage.imageOutputTokens) } } : {}) };
}

export function generalImageReceiptFromResult(result: GeneralImageImageReceipt): GeneralImageImageReceipt {
  return { chargedMicros: result.chargedMicros, costStatus: result.costStatus, ...(result.reservedMicros === undefined ? {} : { reservedMicros: result.reservedMicros }), ...(result.usage ? { usage: result.usage } : {}), ...(result.usageStatus ? { usageStatus: result.usageStatus } : {}) };
}
