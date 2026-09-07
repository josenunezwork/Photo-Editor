import { isExactDataRecord } from '@/lib/automation/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { assertDurableAutomationMetadataSafe } from '@/lib/automation/project/jobs/types';

/** Compatibility limits only. Positive writes await the canonical series parser. */
export const SERIES_DRAFT_STORAGE_LIMITS_V1 = Object.freeze({
  maxRecords: 100,
  maxRecordBytes: 256 * 1024,
  maxTotalBytes: 4 * 1024 * 1024,
  maxCleanupTargets: 1000,
  maxCleanupFences: 100,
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

export interface SeriesDraftCleanupV1 {
  readonly version: 'series-draft-cleanup-v1';
  readonly projectId: string;
  readonly projectIncarnation: string;
  readonly operationId: string;
  readonly targets: readonly Readonly<{ id: string; incarnation: string }>[];
}

function boundedIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}
function boundedStorageJson(value: unknown): string {
  return canonicalStableJson(value, { maxDepth: 16, maxNodes: 16_384,
    maxStringCodeUnits: SERIES_DRAFT_STORAGE_LIMITS_V1.maxRecordBytes,
    maxUtf8Bytes: SERIES_DRAFT_STORAGE_LIMITS_V1.maxRecordBytes });
}

/** Content-free retry descriptor. It cannot recreate a draft or publication permission. */
export function parseSeriesDraftCleanupV1(value: unknown): SeriesDraftCleanupV1 | null {
  try {
    const parsed: unknown = JSON.parse(boundedStorageJson(value));
    if (!isExactDataRecord(parsed) || Object.keys(parsed).sort().join(',') !== 'operationId,projectId,projectIncarnation,targets,version'
      || parsed.version !== 'series-draft-cleanup-v1' || !boundedIdentity(parsed.projectId)
      || !boundedIdentity(parsed.projectIncarnation) || !boundedIdentity(parsed.operationId)
      || !Array.isArray(parsed.targets) || parsed.targets.length > SERIES_DRAFT_STORAGE_LIMITS_V1.maxCleanupTargets) return null;
    const targets: { id: string; incarnation: string }[] = [];
    for (const entry of parsed.targets) {
      if (!isExactDataRecord(entry) || Object.keys(entry).sort().join(',') !== 'id,incarnation'
        || !boundedIdentity(entry.id) || !boundedIdentity(entry.incarnation)
        || targets.some(target => target.id === entry.id)) return null;
      targets.push(Object.freeze({ id: entry.id, incarnation: entry.incarnation }));
    }
    assertDurableAutomationMetadataSafe(parsed);
    return Object.freeze({ version: 'series-draft-cleanup-v1', projectId: parsed.projectId,
      projectIncarnation: parsed.projectIncarnation, operationId: parsed.operationId, targets: Object.freeze(targets) });
  } catch { return null; }
}

export function seriesDraftCleanupKeyV1(capture: SeriesDraftCleanupV1): string[] {
  return ['series-deletion-fence-v1', capture.projectId, capture.projectIncarnation, capture.operationId];
}

export function parseSeriesDraftCleanupFenceV1(value: unknown): SeriesDraftCleanupV1 | null {
  if (!isExactDataRecord(value) || Object.keys(value).sort().join(',') !== 'fence,id,projectId') return null;
  const capture = parseSeriesDraftCleanupV1(value.fence);
  return capture && value.projectId === capture.projectId && Array.isArray(value.id)
    && value.id.length === 4 && value.id.every((part, index) => part === seriesDraftCleanupKeyV1(capture)[index]) ? capture : null;
}

/** Storage envelope projection, never a parser for or a reader of draft payloads. */
export function inspectSeriesDraftStorageValueV1(value: unknown): Readonly<{
  id: string; projectId: string; retiredAt: number | null; bytes: number;
}> | null {
  try {
    // Bound traversal before any recursive metadata policy sees untrusted storage.
    const encoded = boundedStorageJson(value);
    assertDurableAutomationMetadataSafe(value);
    const fence = parseSeriesDraftCleanupFenceV1(value);
    if (fence) return { id: fence.operationId, projectId: fence.projectId, retiredAt: null,
      bytes: new TextEncoder().encode(encoded).byteLength };
    if (!isExactDataRecord(value) || value.storageVersion !== 1
      || !Object.keys(value).every(key => ['id', 'payload', 'projectId', 'retiredAt', 'storageVersion', 'updatedAt', 'incarnation', 'projectIncarnation'].includes(key))
      || !Object.prototype.hasOwnProperty.call(value, 'payload') || !boundedIdentity(value.id) || !boundedIdentity(value.projectId)
      || value.incarnation !== undefined && !boundedIdentity(value.incarnation)
      || value.projectIncarnation !== undefined && !boundedIdentity(value.projectIncarnation)
      || !Number.isSafeInteger(value.updatedAt) || (value.updatedAt as number) < 0
      || !(value.retiredAt === null || Number.isSafeInteger(value.retiredAt)
        && (value.retiredAt as number) >= 0 && (value.retiredAt as number) <= (value.updatedAt as number))) return null;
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
