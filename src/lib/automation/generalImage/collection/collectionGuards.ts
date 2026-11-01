import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageCollectionBudgets } from './collectionTypes';
export const collectionId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
export const collectionHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const collectionCount = (value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum;
export const collectionText = (value: unknown, maximum: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
export const COLLECTION_JSON_BUDGET = Object.freeze({ maxDepth: 18, maxNodes: 40000, maxStringCodeUnits: 2_000_000, maxUtf8Bytes: 4 * 1024 * 1024 });
export function parseGeneralImageCollectionBudgets(value: unknown): GeneralImageCollectionBudgets | null {
  const v = readExactDataRecord(value, { required: ['modelMicros', 'imageMicros', 'totalMicros'] });
  return v && collectionCount(v.modelMicros) && collectionCount(v.imageMicros) && collectionCount(v.totalMicros)
    ? { modelMicros: v.modelMicros, imageMicros: v.imageMicros, totalMicros: v.totalMicros } : null;
}
