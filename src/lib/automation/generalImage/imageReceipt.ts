import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageImageReceipt } from './types';

/** Spending survives unusable pixels; this parser admits only the receipt, independently of the image. */
export function parseGeneralImageImageReceipt(value: unknown): GeneralImageImageReceipt | null {
  const v = readExactDataRecord(value, { required: ['chargedMicros', 'costStatus'], optional: ['usage', 'reservedMicros', 'usageStatus'] });
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (!v || !count(v.chargedMicros) || (v.costStatus !== 'actual' && v.costStatus !== 'reported' && v.costStatus !== 'upper-bound')) return null;
  if (v.reservedMicros !== undefined && (!count(v.reservedMicros) || v.reservedMicros < 1 || v.reservedMicros > 100_000_000)) return null;
  if (v.usageStatus !== undefined && (v.usageStatus !== 'unavailable' || v.costStatus !== 'upper-bound' || v.usage !== undefined)) return null;
  const usage = v.usage === undefined ? null : readExactDataRecord(v.usage, { required: ['textInputTokens', 'imageInputTokens', 'cachedTextInputTokens', 'cachedImageInputTokens', 'imageOutputTokens'] });
  if (v.usage !== undefined && (!usage || Object.values(usage).some(n => !count(n)) || Number(usage.cachedTextInputTokens) > Number(usage.textInputTokens) || Number(usage.cachedImageInputTokens) > Number(usage.imageInputTokens))) return null;
  if (v.costStatus === 'actual' && (!usage || v.reservedMicros === undefined)) return null;
  return { chargedMicros: v.chargedMicros, costStatus: v.costStatus as GeneralImageImageReceipt['costStatus'], ...(v.reservedMicros === undefined ? {} : { reservedMicros: v.reservedMicros as number }), ...(v.usageStatus === 'unavailable' ? { usageStatus: 'unavailable' as const } : {}), ...(usage ? { usage: { textInputTokens: Number(usage.textInputTokens), imageInputTokens: Number(usage.imageInputTokens), cachedTextInputTokens: Number(usage.cachedTextInputTokens), cachedImageInputTokens: Number(usage.cachedImageInputTokens), imageOutputTokens: Number(usage.imageOutputTokens) } } : {}) };
}

export function generalImageReceiptFromResult(result: GeneralImageImageReceipt): GeneralImageImageReceipt {
  return { chargedMicros: result.chargedMicros, costStatus: result.costStatus, ...(result.reservedMicros === undefined ? {} : { reservedMicros: result.reservedMicros }), ...(result.usage ? { usage: result.usage } : {}), ...(result.usageStatus ? { usageStatus: result.usageStatus } : {}) };
}
