import { seriesPutBackMayReplaceV1 } from './seriesPutBack';
import { isExactDataRecord } from '@/lib/automation/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { assertDurableAutomationMetadataSafe } from '@/lib/automation/project/jobs/types';

/** Finite sidecar and cleanup limits. Active records are never evicted to admit work. */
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
  readonly writesEnabled: true;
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
      || !Object.keys(value).every(key => ['id', 'payload', 'projectId', 'retiredAt', 'storageVersion', 'updatedAt', 'incarnation', 'projectIncarnation', 'revision'].includes(key))
      || !Object.prototype.hasOwnProperty.call(value, 'payload') || !boundedIdentity(value.id) || !boundedIdentity(value.projectId)
      || value.incarnation !== undefined && !boundedIdentity(value.incarnation)
      || value.projectIncarnation !== undefined && !boundedIdentity(value.projectIncarnation)
      || value.revision !== undefined && (!Number.isSafeInteger(value.revision) || (value.revision as number) < 0)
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

export type SeriesDraftPayloadV1 = import('@/lib/automation/agent/creativePartner/assignmentTypes').SeriesPreparationStateV1
  | import('@/lib/automation/agent/creativePartner/assignmentTypes').SeriesDraftManifestV1
  | import('@/lib/automation/agent/creativePartner/assignmentTypes').SeriesPublicationJournalV1
  | import('./seriesPutBack').SeriesPutBackJournalV1;
export interface SeriesDraftRecordV1 {
  readonly storageVersion: 1; readonly id: string; readonly projectId: string; readonly projectIncarnation: string;
  readonly incarnation: string; readonly revision: number; readonly updatedAt: number; readonly retiredAt: number | null;
  readonly payload: SeriesDraftPayloadV1;
}

/** Positive readers recognize only closed canonical payloads; legacy/newer data stays inert. */
export async function verifySeriesDraftPayloadV1(value: unknown): Promise<SeriesDraftPayloadV1 | null> {
  let snapshot: unknown;
  try { snapshot = JSON.parse(boundedStorageJson(value)); } catch { return null; }
  const { parseSeriesPreparationStateV1 } = await import('@/lib/automation/agent/creativePartner/assignmentValidation');
  const { verifySeriesDraftManifestV1, verifySeriesPublicationJournalV1 } = await import('@/lib/automation/agent/creativePartner/assignmentCanonical');
  const { verifySeriesPutBackJournalV1 } = await import('./seriesPutBack');
  return parseSeriesPreparationStateV1(snapshot) ?? await verifySeriesDraftManifestV1(snapshot) ?? await verifySeriesPublicationJournalV1(snapshot) ?? await verifySeriesPutBackJournalV1(snapshot);
}

export function seriesDraftPayloadProjectV1(value: SeriesDraftPayloadV1): string {
  return value.version === 'series-preparation-state-v1' ? value.scope.projectId
    : value.version === 'series-draft-manifest-v1' ? value.scope.projectId : value.version === 'series-put-back-journal-v1' ? value.projectId : value.manifest.scope.projectId;
}

export async function verifySeriesDraftRecordV1(value: unknown): Promise<SeriesDraftRecordV1 | null> {
  let snapshot: unknown;
  try { snapshot = JSON.parse(boundedStorageJson(value)); } catch { return null; }
  if (!isExactDataRecord(snapshot) || Object.keys(snapshot).sort().join(',') !== 'id,incarnation,payload,projectId,projectIncarnation,retiredAt,revision,storageVersion,updatedAt'
    || snapshot.storageVersion !== 1 || !boundedIdentity(snapshot.id) || !boundedIdentity(snapshot.projectId)
    || !boundedIdentity(snapshot.projectIncarnation) || !boundedIdentity(snapshot.incarnation)
    || !Number.isSafeInteger(snapshot.revision) || (snapshot.revision as number) < 0
    || !Number.isSafeInteger(snapshot.updatedAt) || (snapshot.updatedAt as number) < 0
    || !(snapshot.retiredAt === null || Number.isSafeInteger(snapshot.retiredAt) && (snapshot.retiredAt as number) >= 0
      && (snapshot.retiredAt as number) <= (snapshot.updatedAt as number))) return null;
  const payload = await verifySeriesDraftPayloadV1(snapshot.payload);
  if (!payload || seriesDraftPayloadProjectV1(payload) !== snapshot.projectId
    || payload.version === 'series-draft-manifest-v1' && payload.projectIncarnation !== snapshot.projectIncarnation
    || payload.version === 'series-publication-journal-v1' && payload.manifest.projectIncarnation !== snapshot.projectIncarnation
    || payload.version === 'series-put-back-journal-v1' && payload.projectIncarnation !== snapshot.projectIncarnation) return null;
  try { assertDurableAutomationMetadataSafe(snapshot); } catch { return null; }
  return Object.freeze({ storageVersion: 1, id: snapshot.id, projectId: snapshot.projectId, projectIncarnation: snapshot.projectIncarnation,
    incarnation: snapshot.incarnation, revision: snapshot.revision as number, updatedAt: snapshot.updatedAt as number,
    retiredAt: snapshot.retiredAt as number | null, payload });
}

/** Durable bookkeeping can advance facts, never refund work or restart a stopped/uncertain run. */
export function seriesDraftPayloadMayReplaceV1(previous: SeriesDraftPayloadV1, next: SeriesDraftPayloadV1): boolean {
  if (previous.version !== next.version) return false;
  if (previous.version === 'series-draft-manifest-v1') return JSON.stringify(previous) === JSON.stringify(next);
  if (previous.version === 'series-preparation-state-v1' && next.version === 'series-preparation-state-v1') {
    if (JSON.stringify(previous.scope) !== JSON.stringify(next.scope)
      || previous.budget.allowanceId !== next.budget.allowanceId || previous.budget.previousAllowanceId !== next.budget.previousAllowanceId
      || previous.budget.providerAllowanceId !== next.budget.providerAllowanceId || previous.budget.activeMillisecondsSpent > next.budget.activeMillisecondsSpent
      || previous.status === 'stopped' && next.status !== 'stopped' || previous.status === 'stopping' && !['stopping', 'stopped'].includes(next.status)) return false;
    return previous.budget.targets.every((target, index) => {
      const updated = next.budget.targets[index];
      return updated && updated.documentRefId === target.documentRefId && updated.initialAttemptsSpent >= target.initialAttemptsSpent
        && updated.rebuildAttemptsSpent >= target.rebuildAttemptsSpent && updated.activeMillisecondsSpent >= target.activeMillisecondsSpent;
    });
  }
  if (previous.version === 'series-put-back-journal-v1' && next.version === 'series-put-back-journal-v1') return seriesPutBackMayReplaceV1(previous, next);
  if (previous.version !== 'series-publication-journal-v1' || next.version !== 'series-publication-journal-v1') return false;
  if (previous.jobId !== next.jobId || previous.createdAt !== next.createdAt || previous.updatedAt > next.updatedAt
    || JSON.stringify(previous.manifest) !== JSON.stringify(next.manifest) || JSON.stringify(previous.review) !== JSON.stringify(next.review)
    || previous.targets.length !== next.targets.length
    || ['stopped', 'settled', 'uncertain'].includes(previous.status) && JSON.stringify(previous) !== JSON.stringify(next)
    || previous.status === 'stopping' && next.status === 'running') return false;
  let changedTargets = 0;
  return previous.targets.every((target, index) => {
    const updated = next.targets[index]!;
    if (JSON.stringify(target) === JSON.stringify(updated)) return true;
    changedTargets++;
    if (changedTargets > 1 || target.documentRefId !== updated.documentRefId || target.publicationId !== updated.publicationId
      || target.versionId !== updated.versionId || target.nextHeadTileDocumentId !== updated.nextHeadTileDocumentId) return false;
    return target.status === 'not-dispatched' ? updated.status === 'dispatching' || updated.status === 'refused'
      : target.status === 'dispatching' && ['committed', 'refused', 'uncertain'].includes(updated.status);
  });
}
