import { isExactDataRecord } from '@/lib/automation/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { assertDurableAutomationMetadataSafe } from '@/lib/automation/project/jobs/types';

/** Compatibility limits only. Positive writes await the canonical series parser. */
export const SERIES_DRAFT_STORAGE_LIMITS_V1 = Object.freeze({
  maxRecords: 100,
  maxRecordBytes: 256 * 1024,
  maxTotalBytes: 4 * 1024 * 1024,
});

export interface SeriesDraftStorageInspectionV1 {
  readonly records: number;
  /** Lower bound when unknownRecords is nonzero; never advertised as full usage. */
  readonly measuredBytes: number;
  readonly unknownRecords: number;
  /** Null means unknown records prevent a complete capacity assessment. */
  readonly overLimit: boolean | null;
  readonly writesEnabled: false;
  readonly influenceEnabled: false;
}

/** Storage envelope projection, never a parser for or a reader of draft payloads. */
export function inspectSeriesDraftStorageValueV1(value: unknown): Readonly<{
  id: string; projectId: string; retiredAt: number | null; bytes: number;
}> | null {
  try {
    if (!isExactDataRecord(value) || value.storageVersion !== 1
      || Object.keys(value).sort().join(',') !== 'id,payload,projectId,retiredAt,storageVersion,updatedAt'
      || typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 128
      || typeof value.projectId !== 'string' || value.projectId.length === 0 || value.projectId.length > 128
      || !Number.isSafeInteger(value.updatedAt) || (value.updatedAt as number) < 0
      || !(value.retiredAt === null || Number.isSafeInteger(value.retiredAt)
        && (value.retiredAt as number) >= 0 && (value.retiredAt as number) <= (value.updatedAt as number))) return null;
    // Bound traversal before the recursive metadata policy sees untrusted storage.
    const encoded = canonicalStableJson(value, { maxDepth: 16, maxNodes: 16_384,
      maxStringCodeUnits: SERIES_DRAFT_STORAGE_LIMITS_V1.maxRecordBytes,
      maxUtf8Bytes: SERIES_DRAFT_STORAGE_LIMITS_V1.maxRecordBytes });
    assertDurableAutomationMetadataSafe(value);
    return { id: value.id, projectId: value.projectId, retiredAt: value.retiredAt as number | null,
      bytes: new TextEncoder().encode(encoded).byteLength };
  } catch { return null; }
}

/** Unknown/newer envelopes remain inert and are never automatically discarded. */
export function seriesDraftStorageMayCollectV1(value: unknown, now: number, retentionMs: number): boolean {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(retentionMs) || retentionMs < 0) return false;
  const record = inspectSeriesDraftStorageValueV1(value);
  return record !== null && record.retiredAt !== null && record.retiredAt < now - retentionMs;
}
