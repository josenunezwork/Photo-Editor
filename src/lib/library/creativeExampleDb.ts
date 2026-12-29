/** ADR 0078: explicit, project-local examples. Loaded only by the creative UI. */
import type { CreativeMemoryEventV1, CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { parseCreativeMemoryEventV1, parseCreativeProjectExampleV1 } from '@/lib/automation/agent/creative/memoryEvents';
import { creativeIdentifierIsValidV1 } from '@/lib/automation/agent/creative/creativeSessionValidation';
import { sha256Blob } from '@/lib/automation/core/digest';
import { isExactDataRecord } from '@/lib/automation/guards';
import { validateEncodedImage } from '@/lib/referenceImages/encodedImage';

import { CREATIVE_CONTINUITY_OWNED_PREVIEW_PREFIX_V1, createCreativeCompanionAccountingV1, creativeContinuityKeyV1,
  creativeContinuityProjectEpochV1, creativeMemoryReservationBytesV1 } from './creativeCompanionActions';
import { creativeCompanionProjectIdV1, creativeContinuityJsonBytes, creativeContinuityProjectIdV1, runCreativeExampleTransactionV1 } from './libraryDb';

export { runCreativeExampleTransactionV1, deleteCreativeAssignmentDataV1, clearCreativeAssignmentDataV1 } from './libraryDb';

const { creativeContinuityMetadataUsageV1 } = createCreativeCompanionAccountingV1({
  continuityProjectId: creativeContinuityProjectIdV1,
  jsonBytes: creativeContinuityJsonBytes,
});

export const CREATIVE_EXAMPLE_LIMITS_V1 = Object.freeze({
  longestEdge: 512, imageBytes: 1024 * 1024, projectExamples: 3,
  totalImageBytes: 32 * 1024 * 1024, projectEvents: 100,
  projectMetadataBytes: 64 * 1024, totalMetadataBytes: 1024 * 1024,
});

interface ExampleRow {
  id: string; kind: 'example'; projectId: string; assignmentId: string | null;
  example: CreativeProjectExampleV1; blob: Blob; width: number; height: number; revision: number;
}
interface EventRow {
  id: string; kind: 'event'; projectId: string; assignmentId: string;
  event: CreativeMemoryEventV1; revision: number;
}
interface AssignmentTombstone { id: string; kind: 'assignment-deleted'; assignmentId: string }
interface SettlementTombstone { id: string; kind: 'settlement-revoked'; projectId: string; assignmentId: string; settlementId: string }
interface MemoryClosedRow { id: string; kind: 'memory-closed'; projectId: string }
interface LifecycleRow { id: 'lifecycle'; kind: 'lifecycle'; epoch: string; memoryClosed?: true }
/** Another project's row this build cannot read. It still counts toward the shared limits and is never shown, changed or used. */
interface UnreadableForeignRow { id: string; kind: 'unreadable-foreign'; projectId: string; metadataBytes: number; imageBytes: number }
type StoredRow = ExampleRow | EventRow | AssignmentTombstone | SettlementTombstone | MemoryClosedRow | LifecycleRow | UnreadableForeignRow;

export interface CreativeExampleTotalsV1 {
  projectExamples: number; projectEvents: number; projectMetadataBytes: number;
  totalImageBytes: number; totalMetadataBytes: number;
}
export type CreativeExampleRefusalV1 = 'invalid' | 'invalid-preview' | 'preview-unavailable'
  | 'project-missing' | 'example-missing' | 'assignment-deleted' | 'conflict'
  | 'stale' | 'quota' | 'corrupt-store' | 'memory-paused';
export type CreativeExampleWriteResultV1 =
  | { code: 'saved' | 'unchanged' | 'deleted' | 'revoked'; revision: number; totals: CreativeExampleTotalsV1; memoryPaused?: boolean }
  | { code: 'refused'; reason: CreativeExampleRefusalV1 };
export type CreativeExampleSnapshotResultV1 =
  | { code: 'ready'; examples: readonly Omit<ExampleRow, 'blob' | 'kind' | 'id' | 'assignmentId' | 'projectId'>[];
      events: readonly CreativeMemoryEventV1[]; totals: CreativeExampleTotalsV1; memoryPaused: boolean }
  | { code: 'refused'; reason: CreativeExampleRefusalV1 };

const key = (kind: 'example' | 'event' | 'assignment-deleted' | 'settlement-revoked', ...ids: string[]) => JSON.stringify([kind, ...ids]);
const refusal = (reason: CreativeExampleRefusalV1): Extract<CreativeExampleWriteResultV1, { code: 'refused' }> => ({ code: 'refused', reason });
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every((name) => Object.prototype.hasOwnProperty.call(value, name));

function parseRow(value: unknown): StoredRow | null {
  if (!isExactDataRecord(value)) return null;
  if (value.kind === 'lifecycle') {
    return exactKeys(value, value.memoryClosed === true ? ['id', 'kind', 'epoch', 'memoryClosed'] : ['id', 'kind', 'epoch'])
      && value.id === 'lifecycle' && typeof value.epoch === 'string'
      ? { id: 'lifecycle', kind: 'lifecycle', epoch: value.epoch, ...(value.memoryClosed === true ? { memoryClosed: true } : {}) } : null;
  }
  if (value.kind === 'assignment-deleted') {
    return exactKeys(value, ['id', 'kind', 'assignmentId']) && creativeIdentifierIsValidV1(value.assignmentId)
      && value.id === key('assignment-deleted', value.assignmentId)
      ? { id: value.id, kind: 'assignment-deleted', assignmentId: value.assignmentId } : null;
  }
  if (value.kind === 'memory-closed') {
    return exactKeys(value, ['id', 'kind', 'projectId']) && creativeIdentifierIsValidV1(value.projectId)
      && value.id === JSON.stringify(['memory-closed', value.projectId])
      ? { id: value.id, kind: 'memory-closed', projectId: value.projectId } : null;
  }
  if (value.kind === 'settlement-revoked') {
    return exactKeys(value, ['id', 'kind', 'projectId', 'assignmentId', 'settlementId'])
      && creativeIdentifierIsValidV1(value.projectId) && creativeIdentifierIsValidV1(value.assignmentId)
      && creativeIdentifierIsValidV1(value.settlementId)
      && value.id === key('settlement-revoked', value.projectId, value.assignmentId, value.settlementId)
      ? { id: value.id, kind: 'settlement-revoked', projectId: value.projectId, assignmentId: value.assignmentId, settlementId: value.settlementId } : null;
  }
  if (!creativeIdentifierIsValidV1(value.projectId) || !(value.assignmentId === null || creativeIdentifierIsValidV1(value.assignmentId)) || !positive(value.revision)) return null;
  if (value.kind === 'example') {
    const example = parseCreativeProjectExampleV1(value.example);
    if (!exactKeys(value, ['id', 'kind', 'projectId', 'assignmentId', 'example', 'blob', 'width', 'height', 'revision'])
      || !example || value.id !== key('example', example.projectId, example.id)
      || value.projectId !== example.projectId || value.assignmentId !== example.assignmentId
      || !(value.blob instanceof Blob) || value.blob.type !== 'image/png'
      || value.blob.size < 1 || value.blob.size > CREATIVE_EXAMPLE_LIMITS_V1.imageBytes
      || !positive(value.width) || !positive(value.height)
      || Math.max(value.width, value.height) > CREATIVE_EXAMPLE_LIMITS_V1.longestEdge) return null;
    return { id: value.id, kind: 'example', projectId: value.projectId, assignmentId: value.assignmentId,
      example, blob: value.blob, width: value.width, height: value.height, revision: value.revision };
  }
  if (value.kind === 'event') {
    const event = parseCreativeMemoryEventV1(value.event);
    if (!exactKeys(value, ['id', 'kind', 'projectId', 'assignmentId', 'event', 'revision'])
      || !event || typeof value.assignmentId !== 'string' || value.id !== key('event', value.projectId, event.eventId)) return null;
    return { id: value.id, kind: 'event', projectId: value.projectId, assignmentId: value.assignmentId, event, revision: value.revision };
  }
  return null;
}

const metadataBytes = (row: object) => new TextEncoder().encode(JSON.stringify({ ...row, blob: undefined })).length;

/** The primary key names the owner, so a damaged field can never pass this project's own row off as another's. */
function unreadableForeignRow(value: unknown, projectId: string): UnreadableForeignRow | null {
  if (!isExactDataRecord(value) || typeof value.id !== 'string') return null;
  const owner = creativeCompanionProjectIdV1(value.id);
  if (owner === null || owner === projectId) return null;
  try {
    return { id: value.id, kind: 'unreadable-foreign', projectId: owner, metadataBytes: metadataBytes(value),
      imageBytes: value.blob instanceof Blob ? value.blob.size : 0 };
  } catch { return null; }
}

/** Null when `projectId`, or a row all projects share, cannot be read. One project's damage never closes another. */
function rowsFrom(values: readonly unknown[], projectId: string): StoredRow[] | null {
  const rows: StoredRow[] = [];
  const settlements = new Set<string>();
  for (const value of values) {
    const row = parseRow(value) ?? unreadableForeignRow(value, projectId);
    if (!row) return null;
    rows.push(row);
  }
  for (const row of rows) {
    if (row.kind !== 'event' || row.projectId !== projectId) continue;
    if (row.event.verdict !== 'revoked' && (projectMemoryClosed(rows, row.projectId)
      || settlementRevoked(rows, row.projectId, row.assignmentId, row.event.settlementId))) return null;
    const settlement = JSON.stringify([row.projectId, row.event.settlementId]);
    if (settlements.has(settlement)) return null;
    settlements.add(settlement);
    const example = rows.find((candidate): candidate is ExampleRow => candidate.kind === 'example'
      && candidate.projectId === row.projectId && candidate.example.id === row.event.exampleId);
    if (!example) return null;
  }
  return rows;
}

function totals(rows: readonly StoredRow[], projectId: string, continuity: readonly unknown[]): CreativeExampleTotalsV1 {
  const result = { projectExamples: 0, projectEvents: 0, projectMetadataBytes: 0, totalImageBytes: 0, totalMetadataBytes: 0 };
  for (const row of rows) {
    const bytes = row.kind === 'unreadable-foreign' ? row.metadataBytes : metadataBytes(row);
    result.totalMetadataBytes += bytes;
    if (row.kind === 'unreadable-foreign') result.totalImageBytes += row.imageBytes;
    if (row.kind === 'example') result.totalImageBytes += row.blob.size;
    if (!('projectId' in row) || row.projectId !== projectId) continue;
    result.projectMetadataBytes += bytes;
    if (row.kind === 'example') result.projectExamples += 1;
    if (row.kind === 'event' || row.kind === 'settlement-revoked') result.projectEvents += 1;
  }
  const reserved = creativeMemoryReservationBytesV1(rows, projectId);
  result.totalMetadataBytes += reserved.totalBytes;
  result.projectMetadataBytes += reserved.projectBytes;
  const context = creativeContinuityMetadataUsageV1(continuity, projectId);
  result.totalMetadataBytes += context.totalBytes;
  result.projectMetadataBytes += context.projectBytes;
  return result;
}

function withinQuota(value: CreativeExampleTotalsV1): boolean {
  const limit = CREATIVE_EXAMPLE_LIMITS_V1;
  return value.projectExamples <= limit.projectExamples && value.projectEvents <= limit.projectEvents
    && value.projectMetadataBytes <= limit.projectMetadataBytes && value.totalImageBytes <= limit.totalImageBytes
    && value.totalMetadataBytes <= limit.totalMetadataBytes;
}
const memoryClosedRow = (projectId: string): MemoryClosedRow => ({ id: JSON.stringify(['memory-closed', projectId]), kind: 'memory-closed', projectId });
const projectMemoryClosed = (rows: readonly StoredRow[], projectId: string) => rows.some((row) => row.kind === 'memory-closed' && row.projectId === projectId);
const globalMemoryClosed = (rows: readonly StoredRow[]) => rows.some((row) => row.kind === 'lifecycle' && row.memoryClosed === true);
const memoryClosed = (rows: readonly StoredRow[], projectId: string) => globalMemoryClosed(rows) || projectMemoryClosed(rows, projectId);

const epoch = (rows: readonly StoredRow[]) => rows.find((row): row is LifecycleRow => row.kind === 'lifecycle')?.epoch ?? null;
const retired = (rows: readonly StoredRow[], assignmentId: string | null) => assignmentId !== null && rows.some((row) => row.kind === 'assignment-deleted' && row.assignmentId === assignmentId);
const settlementRevoked = (rows: readonly StoredRow[], projectId: string, assignmentId: string, settlementId: string) => rows.some(
  (row) => row.kind === 'settlement-revoked' && row.projectId === projectId && row.assignmentId === assignmentId && row.settlementId === settlementId,
);
const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const advanceLifecycle = (store: IDBObjectStore, rows: readonly StoredRow[]): LifecycleRow => {
  const row: LifecycleRow = { id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID(),
    ...(globalMemoryClosed(rows) ? { memoryClosed: true } : {}) };
  store.put(row);
  return row;
};

/** Canonical pixels only, checked before decoding, with decoded resource release. */
async function validatePreview(blob: Blob) {
  if (!(blob instanceof Blob) || blob.size > CREATIVE_EXAMPLE_LIMITS_V1.imageBytes || blob.size < 1 || blob.type !== 'image/png') return null;
  const image = await validateEncodedImage(blob, 'image/png', { canonicalizer: async (input, _mime, dimensions) => {
    if (Math.max(dimensions.width, dimensions.height) > CREATIVE_EXAMPLE_LIMITS_V1.longestEdge) throw new Error('Creative preview too large.');
    const decoded = await createImageBitmap(input);
    try {
      if (decoded.width !== dimensions.width || decoded.height !== dimensions.height) throw new Error('Creative preview dimensions do not match.');
      return input;
    } finally { decoded.close(); }
  } });
  return image;
}

declare const preparedExampleBrand: unique symbol;
export interface PreparedCreativeExampleSaveV1 { readonly [preparedExampleBrand]: true }
interface PreparedExampleState {
  example: CreativeProjectExampleV1; event: CreativeMemoryEventV1 | null; initial: StoredRow[];
  image: NonNullable<Awaited<ReturnType<typeof validatePreview>>>;
  /**
   * The project's content-free context epoch observed while preparing. A global
   * epoch alone cannot see a single project's Forget, so a prepared write that
   * straddles one would otherwise commit into a project that no longer keeps it.
   */
  projectEpoch: string | null;
  /**
   * An explicit standalone Save Example is an independent claim on the image; it
   * revokes any exclusive preview ownership a saved direction still holds.
   */
  independent: boolean;
}
const preparedExamples = new WeakMap<PreparedCreativeExampleSaveV1, PreparedExampleState>();

/** Validated bytes only; no store write or publication permission. */
export async function prepareCreativeExampleSaveV1(input: CreativeProjectExampleV1, preview: Blob,
  initialEvent?: CreativeMemoryEventV1,
  options?: Readonly<{ independent?: boolean }>,
): Promise<{ code: 'ready'; ticket: PreparedCreativeExampleSaveV1 } | Extract<CreativeExampleWriteResultV1, { code: 'refused' }>> {
  const example = parseCreativeProjectExampleV1(input);
  const event = initialEvent === undefined ? null : parseCreativeMemoryEventV1(initialEvent);
  if (!example || (initialEvent !== undefined && (!event || event.verdict === 'revoked'
    || event.exampleId !== example.id || example.assignmentId === null))) return refusal('invalid');
  const captured = await runCreativeExampleTransactionV1('readonly', (_projects, values, _store, continuity) =>
    ({ rows: rowsFrom(values, example.projectId), projectEpoch: creativeContinuityProjectEpochV1(continuity, example.projectId) }));
  const initial = captured.rows;
  if (!initial) return refusal('corrupt-store');
  const installed = initial.find((row): row is ExampleRow => row.kind === 'example' && row.projectId === example.projectId && row.example.id === example.id);
  if (installed) {
    try {
      if (!(await validatePreview(installed.blob)) || await sha256Blob(installed.blob) !== installed.example.previewDigest) return refusal('corrupt-store');
    } catch { return refusal('corrupt-store'); }
  }
  let image;
  try { image = await validatePreview(preview); } catch { return refusal('invalid-preview'); }
  if (!image) return refusal('invalid-preview');
  if (await sha256Blob(image.blob) !== example.previewDigest) return refusal('invalid-preview');
  const ticket = Object.freeze({}) as PreparedCreativeExampleSaveV1;
  preparedExamples.set(ticket, { example, event, initial, image, projectEpoch: captured.projectEpoch,
    independent: options?.independent === true });
  return { code: 'ready', ticket };
}

/** Exact shared-transaction insertion, also used by atomic Save Direction. */
export function commitPreparedCreativeExampleSaveV1(ticket: PreparedCreativeExampleSaveV1,
  projects: readonly { id: string }[], values: readonly unknown[], store: IDBObjectStore,
  continuity: readonly unknown[], continuityStore?: IDBObjectStore): CreativeExampleWriteResultV1 {
  const prepared = preparedExamples.get(ticket);
  if (!prepared) return refusal('invalid');
  const { example, event, initial, image } = prepared;

    const rows = rowsFrom(values, example.projectId);
    if (!rows) return refusal('corrupt-store');
    if (event && globalMemoryClosed(rows)) return refusal('memory-paused');
    if (epoch(rows) !== epoch(initial)) return refusal('stale');
    // A project Forget deliberately leaves the global epoch alone, so the
    // per-project epoch is the only thing that can see it from here.
    if (creativeContinuityProjectEpochV1(continuity, example.projectId) !== prepared.projectEpoch) return refusal('stale');
    if (!projects.some((project) => project.id === example.projectId)) return refusal('project-missing');
    if (retired(rows, example.assignmentId)) return refusal('assignment-deleted');
    const id = key('example', example.projectId, example.id);
    const existing = rows.find((row) => row.id === id);
    if (existing && (existing.kind !== 'example' || !equal(existing.example, example))) return refusal('conflict');
    const row: ExampleRow = { id, kind: 'example', projectId: example.projectId, assignmentId: example.assignmentId,
      example, blob: image.blob, width: image.width, height: image.height, revision: 1 };
    const next = existing ? [...rows] : [...rows, row];
    let newEvent: EventRow | null = null;
    if (event) {
      if (memoryClosed(rows, example.projectId)) return refusal('memory-paused');
      if (settlementRevoked(rows, example.projectId, example.assignmentId!, event.settlementId)) return refusal('conflict');
      const prior = rows.find((candidate): candidate is EventRow => candidate.kind === 'event'
        && candidate.projectId === example.projectId && (candidate.event.eventId === event.eventId || candidate.event.settlementId === event.settlementId));
      if (prior && (!equal(prior.event, event) || prior.assignmentId !== example.assignmentId)) return refusal('conflict');
      if (!prior) {
        newEvent = { id: key('event', example.projectId, event.eventId), kind: 'event', projectId: example.projectId,
          assignmentId: example.assignmentId!, event, revision: 1 };
        next.push(newEvent);
      }
    }
    // An explicit standalone Save Example is an independent claim on these
    // pixels: it replaces a saved direction's exclusive ownership with a durable,
    // content-free shared marker, so a later Delete keeps the image and says so.
    const claimId = creativeContinuityKeyV1(example.projectId, `${CREATIVE_CONTINUITY_OWNED_PREVIEW_PREFIX_V1}${example.id}`);
    const revokedClaim = prepared.independent && continuityStore
      ? continuity.filter((value) => isExactDataRecord(value) && value.id === claimId && value.kind === 'context-owned-preview') : [];
    const sharedMarker = revokedClaim.length > 0
      ? { id: claimId, kind: 'context-shared-preview', projectId: example.projectId, assignmentId: null, exampleId: example.id } : null;
    const nextContinuity = sharedMarker
      ? [...continuity.filter((value) => !revokedClaim.includes(value)), sharedMarker] : continuity;
    const counted = totals(next, example.projectId, nextContinuity);
    if (!withinQuota(counted)) return refusal('quota');
    if (!existing) store.put(row);
    if (newEvent) store.put(newEvent);
    if (sharedMarker) continuityStore?.put(sharedMarker);
    return { code: existing && !newEvent ? 'unchanged' : 'saved', revision: existing && 'revision' in existing ? existing.revision : 1, totals: counted };

}

/** Explicit Save Example; an optional inspected settlement is stored atomically. */
export async function saveCreativeExampleV1(input: CreativeProjectExampleV1, preview: Blob,
  initialEvent?: CreativeMemoryEventV1): Promise<CreativeExampleWriteResultV1> {
  const prepared = await prepareCreativeExampleSaveV1(input, preview, initialEvent, { independent: true });
  if (prepared.code !== 'ready') return prepared;
  return runCreativeExampleTransactionV1('readwrite', (projects, values, store, continuity, continuityStore) =>
    commitPreparedCreativeExampleSaveV1(prepared.ticket, projects, values, store, continuity, continuityStore));
}

export async function appendCreativeMemoryEventV1(projectId: string, assignmentId: string, input: CreativeMemoryEventV1): Promise<CreativeExampleWriteResultV1> {
  const event = parseCreativeMemoryEventV1(input);
  if (!event || event.verdict === 'revoked' || !creativeIdentifierIsValidV1(assignmentId)) return refusal('invalid');
  return runCreativeExampleTransactionV1<CreativeExampleWriteResultV1>('readwrite', (projects, values, store, continuity) => {
    const rows = rowsFrom(values, projectId);
    if (!rows) return refusal('corrupt-store');
    if (!projects.some((project) => project.id === projectId)) return refusal('project-missing');
    if (retired(rows, assignmentId)) return refusal('assignment-deleted');
    if (memoryClosed(rows, projectId)) return refusal('memory-paused');
    if (settlementRevoked(rows, projectId, assignmentId, event.settlementId)) return refusal('conflict');
    const example = rows.find((row): row is ExampleRow => row.kind === 'example' && row.projectId === projectId && row.example.id === event.exampleId);
    if (!example) return refusal('example-missing');
    const prior = rows.find((row): row is EventRow => row.kind === 'event' && row.projectId === projectId
      && (row.event.eventId === event.eventId || row.event.settlementId === event.settlementId));
    if (prior) return equal(prior.event, event) && prior.assignmentId === assignmentId
      ? { code: 'unchanged', revision: prior.revision, totals: totals(rows, projectId, continuity) } : refusal('conflict');
    const row: EventRow = { id: key('event', projectId, event.eventId), kind: 'event', projectId, assignmentId, event, revision: 1 };
    const counted = totals([...rows, row], projectId, continuity);
    if (!withinQuota(counted)) return refusal('quota');
    store.put(row);
    return { code: 'saved', revision: 1, totals: counted };
  });
}

export async function revokeCreativeMemorySettlementV1(projectId: string, assignmentId: string, settlementId: string): Promise<CreativeExampleWriteResultV1> {
  if (![projectId, assignmentId, settlementId].every(creativeIdentifierIsValidV1)) return refusal('invalid');
  return runCreativeExampleTransactionV1<CreativeExampleWriteResultV1>('readwrite', (projects, values, store, continuity) => {
    const rows = rowsFrom(values, projectId);
    if (!rows) return refusal('corrupt-store');
    if (!projects.some((project) => project.id === projectId)) return refusal('project-missing');
    if (retired(rows, assignmentId)) return refusal('assignment-deleted');
    if (memoryClosed(rows, projectId)) return { code: 'unchanged', revision: 0, totals: totals(rows, projectId, continuity), memoryPaused: true };
    const prior = rows.find((row): row is EventRow => row.kind === 'event' && row.projectId === projectId
      && row.assignmentId === assignmentId && row.event.settlementId === settlementId);
    if (settlementRevoked(rows, projectId, assignmentId, settlementId)) {
      return { code: 'unchanged', revision: prior?.revision ?? 0, totals: totals(rows, projectId, continuity) };
    }
    // The negative identity survives example/event deletion, so a delayed append
    // cannot resurrect an old verdict after the example is saved again.
    const tombstone: SettlementTombstone = { id: key('settlement-revoked', projectId, assignmentId, settlementId),
      kind: 'settlement-revoked', projectId, assignmentId, settlementId };
    const revoked: EventRow | null = prior ? { ...prior, event: { ...prior.event, verdict: 'revoked' }, revision: prior.revision + 1 } : null;
    const next = [...rows.map((row) => row === prior && revoked ? revoked : row), tombstone];
    const counted = totals(next, projectId, continuity);
    if (!withinQuota(counted)) {
      // One bounded durable stop replaces influence, never explicitly saved
      // examples. The ordinary writer reserved these exact bytes already.
      const removed = rows.filter((row) => 'projectId' in row && row.projectId === projectId
        && (row.kind === 'event' || row.kind === 'settlement-revoked'));
      const closed = memoryClosedRow(projectId);
      const closedRows = [...rows.filter((row) => !removed.includes(row)), closed];
      const closedTotals = totals(closedRows, projectId, continuity);
      if (!withinQuota(closedTotals)) {
        // Project identity capacity can be exhausted. The fixed global stop
        // uses its reserved lifecycle bytes and never deletes another project.
        const lifecycle: LifecycleRow = { id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID(), memoryClosed: true };
        const globalRows = [...rows.filter((row) => row.kind !== 'lifecycle'), lifecycle];
        const globalTotals = totals(globalRows, projectId, continuity);
        if (!withinQuota(globalTotals)) return refusal('quota');
        store.put(lifecycle);
        return { code: 'revoked', revision: 0, totals: globalTotals, memoryPaused: true };
      }
      for (const row of removed) store.delete(row.id);
      store.put(closed);
      return { code: 'revoked', revision: 0, totals: closedTotals, memoryPaused: true };
    }
    if (revoked) store.put(revoked);
    store.put(tombstone);
    return { code: 'revoked', revision: revoked?.revision ?? 0, totals: counted };
  });
}

/** Synchronous metadata projection for the shared transaction; pixels still require the checked reader. */
export function inspectCreativeExampleStorageV1(projectId: string, projects: readonly { id: string }[],
  values: readonly unknown[], continuity: readonly unknown[]): CreativeExampleSnapshotResultV1 {
  const rows = rowsFrom(values, projectId);
  if (!rows || !withinQuota(totals(rows, projectId, continuity))) return { code: 'refused', reason: 'corrupt-store' };
  if (!projects.some(project => project.id === projectId)) return { code: 'refused', reason: 'project-missing' };
  return { code: 'ready', examples: rows.filter((row): row is ExampleRow => row.kind === 'example' && row.projectId === projectId)
    .map(({ example, width, height, revision }) => ({ example, width, height, revision })),
    events: memoryClosed(rows, projectId) ? [] : rows.filter((row): row is EventRow => row.kind === 'event' && row.projectId === projectId).map(row => row.event),
    totals: totals(rows, projectId, continuity), memoryPaused: memoryClosed(rows, projectId) };
}

export async function loadCreativeExamplesV1(projectId: string): Promise<CreativeExampleSnapshotResultV1> {
  let capturedEpoch: string | null = null;
  const result = await runCreativeExampleTransactionV1<CreativeExampleSnapshotResultV1>('readonly', (projects, values, _store, continuity) => {
    const rows = rowsFrom(values, projectId);
    if (!rows || !withinQuota(totals(rows, projectId, continuity))) return { code: 'refused', reason: 'corrupt-store' };
    if (!projects.some((project) => project.id === projectId)) return { code: 'refused', reason: 'project-missing' };
    capturedEpoch = epoch(rows);
    return { code: 'ready', examples: rows.filter((row): row is ExampleRow => row.kind === 'example' && row.projectId === projectId)
      .map(({ example, width, height, revision }) => ({ example, width, height, revision })),
      events: memoryClosed(rows, projectId) ? [] : rows.filter((row): row is EventRow => row.kind === 'event' && row.projectId === projectId).map((row) => row.event),
      totals: totals(rows, projectId, continuity), memoryPaused: memoryClosed(rows, projectId) };
  });
  if (result.code !== 'ready') return result;
  // A metadata row alone does not establish that the saved comparison still
  // exists. Validate one bounded image at a time before exposing influence.
  for (const entry of result.examples) {
    if (!(await readCreativeExamplePreviewV1(projectId, entry.example.id))) return { code: 'refused', reason: 'preview-unavailable' };
  }
  return runCreativeExampleTransactionV1<CreativeExampleSnapshotResultV1>('readonly', (projects, values, _store, continuity) => {
    const rows = rowsFrom(values, projectId);
    if (!rows) return { code: 'refused', reason: 'corrupt-store' };
    if (!projects.some((project) => project.id === projectId) || epoch(rows) !== capturedEpoch) return { code: 'refused', reason: 'stale' };
    const currentEvents = memoryClosed(rows, projectId) ? [] : rows.filter((row): row is EventRow => row.kind === 'event' && row.projectId === projectId).map((row) => row.event);
    const currentExamples = rows.filter((row): row is ExampleRow => row.kind === 'example' && row.projectId === projectId)
      .map(({ example, width, height, revision }) => ({ example, width, height, revision }));
    return result.memoryPaused === memoryClosed(rows, projectId) && equal(result.totals, totals(rows, projectId, continuity))
      && equal(result.events, currentEvents) && equal(result.examples, currentExamples) ? result : { code: 'refused', reason: 'stale' };
  });
}

export async function readCreativeExamplePreviewV1(projectId: string, exampleId: string): Promise<Blob | null> {
  const capture = await runCreativeExampleTransactionV1('readonly', (projects, values) => {
    const rows = rowsFrom(values, projectId);
    if (!rows || !projects.some((project) => project.id === projectId)) return null;
    const row = rows.find((entry): entry is ExampleRow => entry.kind === 'example' && entry.projectId === projectId && entry.example.id === exampleId);
    return row ? { row, epoch: epoch(rows) } : null;
  });
  if (!capture) return null;
  try {
    if (!(await validatePreview(capture.row.blob)) || await sha256Blob(capture.row.blob) !== capture.row.example.previewDigest) return null;
  } catch { return null; }
  return runCreativeExampleTransactionV1('readonly', (_projects, values) => {
    const rows = rowsFrom(values, projectId);
    return rows && epoch(rows) === capture.epoch && rows.some((row) => row.kind === 'example'
      && row.id === capture.row.id && equal(row.example, capture.row.example)) ? capture.row.blob : null;
  });
}

export async function deleteCreativeExampleV1(projectId: string, exampleId: string): Promise<CreativeExampleWriteResultV1> {
  return runCreativeExampleTransactionV1<CreativeExampleWriteResultV1>('readwrite', (_projects, values, store, continuity, continuityStore) => {
    // A corrupt target is still deletable by its exact owned key. Its sibling
    // events are removed by linkage without trusting their influence grammar.
    const removed = values.filter((value) => isExactDataRecord(value) && (value.id === key('example', projectId, exampleId)
      || (value.kind === 'event' && value.projectId === projectId && isExactDataRecord(value.event) && value.event.exampleId === exampleId)));
    const rows = rowsFrom(values.filter((value) => !removed.includes(value)), projectId);
    if (!rows) return refusal('corrupt-store');
    const ownedContext = continuity.filter((value) => isExactDataRecord(value) && typeof value.id === 'string'
      && creativeContinuityProjectIdV1(value.id) === projectId && value.exampleId === exampleId);
    const retainedContext = continuity.filter((value) => !ownedContext.includes(value));
    for (const row of ownedContext) if (isExactDataRecord(row) && typeof row.id === 'string') continuityStore.delete(row.id);
    for (const row of removed) if (isExactDataRecord(row) && typeof row.id === 'string') store.delete(row.id);
    const lifecycle = advanceLifecycle(store, rows);
    return { code: removed.length || ownedContext.length ? 'deleted' : 'unchanged', revision: 0,
      totals: totals([...rows.filter((row) => row.kind !== 'lifecycle'), lifecycle], projectId, retainedContext) };
  });
}
