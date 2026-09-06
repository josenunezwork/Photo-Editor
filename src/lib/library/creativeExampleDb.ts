/** ADR 0078: explicit, project-local examples. Loaded only by the creative UI. */
import type { CreativeMemoryEventV1, CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { parseCreativeMemoryEventV1, parseCreativeProjectExampleV1 } from '@/lib/automation/agent/creative/memoryEvents';
import { creativeIdentifierIsValidV1 } from '@/lib/automation/agent/creative/creativeSessionValidation';
import { sha256Blob } from '@/lib/automation/core/digest';
import { isExactDataRecord } from '@/lib/automation/guards';
import { validateEncodedImage } from '@/lib/referenceImages/encodedImage';

import { isLibraryProject, openCreativeExampleDatabaseV1 } from './libraryDb';
import type { LibraryProject } from './types';

/**
 * ADR 0078's narrow storage port. Project existence, companion metadata,
 * encoded images and quota accounting share one transaction. Work must stay
 * synchronous; decoding/digests happen before this port, never inside it.
 */
export async function runCreativeExampleTransactionV1<T>(
  mode: IDBTransactionMode,
  work: (projects: readonly LibraryProject[], records: readonly unknown[], store: IDBObjectStore) => T,
): Promise<T> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is unavailable; cannot access creative examples.');
  const db = await openCreativeExampleDatabaseV1();
  return new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction;
    try { tx = db.transaction(['projects', 'creativeExamples'], mode); }
    catch (error) { db.close(); reject(error); return; }
    const store = tx.objectStore('creativeExamples');
    const projects = tx.objectStore('projects').getAll();
    const examples = store.getAll();
    let completedReads = 0;
    let result: T;
    let operationError: unknown;
    const ready = () => {
      completedReads += 1;
      if (completedReads !== 2) return;
      try {
        result = work((projects.result as unknown[]).filter(isLibraryProject), examples.result as unknown[], store);
      } catch (error) {
        operationError = error;
        tx.abort();
      }
    };
    projects.onsuccess = ready;
    examples.onsuccess = ready;
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onabort = () => {
      db.close();
      reject(operationError instanceof Error ? operationError : tx.error ?? new Error('Creative example transaction aborted.'));
    };
  });
}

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
interface LifecycleRow { id: 'lifecycle'; kind: 'lifecycle'; epoch: string }
type StoredRow = ExampleRow | EventRow | AssignmentTombstone | LifecycleRow;

export interface CreativeExampleTotalsV1 {
  projectExamples: number; projectEvents: number; projectMetadataBytes: number;
  totalImageBytes: number; totalMetadataBytes: number;
}
export type CreativeExampleRefusalV1 = 'invalid' | 'invalid-preview' | 'preview-unavailable'
  | 'project-missing' | 'example-missing' | 'assignment-deleted' | 'conflict'
  | 'stale' | 'quota' | 'corrupt-store';
export type CreativeExampleWriteResultV1 =
  | { code: 'saved' | 'unchanged' | 'deleted' | 'revoked'; revision: number; totals: CreativeExampleTotalsV1 }
  | { code: 'refused'; reason: CreativeExampleRefusalV1 };
export type CreativeExampleSnapshotResultV1 =
  | { code: 'ready'; examples: readonly Omit<ExampleRow, 'blob' | 'kind' | 'id' | 'assignmentId' | 'projectId'>[];
      events: readonly CreativeMemoryEventV1[]; totals: CreativeExampleTotalsV1 }
  | { code: 'refused'; reason: CreativeExampleRefusalV1 };

const key = (kind: 'example' | 'event' | 'assignment-deleted', ...ids: string[]) => JSON.stringify([kind, ...ids]);
const refusal = (reason: CreativeExampleRefusalV1): CreativeExampleWriteResultV1 => ({ code: 'refused', reason });
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every((name) => Object.prototype.hasOwnProperty.call(value, name));

function parseRow(value: unknown): StoredRow | null {
  if (!isExactDataRecord(value)) return null;
  if (value.kind === 'lifecycle') {
    return exactKeys(value, ['id', 'kind', 'epoch']) && value.id === 'lifecycle' && typeof value.epoch === 'string'
      ? { id: 'lifecycle', kind: 'lifecycle', epoch: value.epoch } : null;
  }
  if (value.kind === 'assignment-deleted') {
    return exactKeys(value, ['id', 'kind', 'assignmentId']) && creativeIdentifierIsValidV1(value.assignmentId)
      && value.id === key('assignment-deleted', value.assignmentId)
      ? { id: value.id, kind: 'assignment-deleted', assignmentId: value.assignmentId } : null;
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

function rowsFrom(values: readonly unknown[]): StoredRow[] | null {
  const rows: StoredRow[] = [];
  const settlements = new Set<string>();
  for (const value of values) {
    const row = parseRow(value);
    if (!row) return null;
    rows.push(row);
  }
  for (const row of rows) {
    if (row.kind !== 'event') continue;
    const settlement = JSON.stringify([row.projectId, row.event.settlementId]);
    if (settlements.has(settlement)) return null;
    settlements.add(settlement);
    const example = rows.find((candidate): candidate is ExampleRow => candidate.kind === 'example'
      && candidate.projectId === row.projectId && candidate.example.id === row.event.exampleId);
    if (!example) return null;
  }
  return rows;
}

function totals(rows: readonly StoredRow[], projectId: string): CreativeExampleTotalsV1 {
  const result = { projectExamples: 0, projectEvents: 0, projectMetadataBytes: 0, totalImageBytes: 0, totalMetadataBytes: 0 };
  for (const row of rows) {
    const bytes = new TextEncoder().encode(JSON.stringify(row.kind === 'example' ? { ...row, blob: undefined } : row)).length;
    result.totalMetadataBytes += bytes;
    if (row.kind === 'example') result.totalImageBytes += row.blob.size;
    if (!('projectId' in row) || row.projectId !== projectId) continue;
    result.projectMetadataBytes += bytes;
    if (row.kind === 'example') result.projectExamples += 1;
    if (row.kind === 'event') result.projectEvents += 1;
  }
  return result;
}

function withinQuota(value: CreativeExampleTotalsV1): boolean {
  const limit = CREATIVE_EXAMPLE_LIMITS_V1;
  return value.projectExamples <= limit.projectExamples && value.projectEvents <= limit.projectEvents
    && value.projectMetadataBytes <= limit.projectMetadataBytes && value.totalImageBytes <= limit.totalImageBytes
    && value.totalMetadataBytes <= limit.totalMetadataBytes;
}
const epoch = (rows: readonly StoredRow[]) => rows.find((row): row is LifecycleRow => row.kind === 'lifecycle')?.epoch ?? null;
const retired = (rows: readonly StoredRow[], assignmentId: string | null) => assignmentId !== null && rows.some((row) => row.kind === 'assignment-deleted' && row.assignmentId === assignmentId);
const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const advanceLifecycle = (store: IDBObjectStore): LifecycleRow => {
  const row: LifecycleRow = { id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID() };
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

/** Explicit Save Example; an optional inspected settlement is stored atomically. */
export async function saveCreativeExampleV1(
  input: CreativeProjectExampleV1, preview: Blob, initialEvent?: CreativeMemoryEventV1,
): Promise<CreativeExampleWriteResultV1> {
  const example = parseCreativeProjectExampleV1(input);
  const event = initialEvent === undefined ? null : parseCreativeMemoryEventV1(initialEvent);
  if (!example || (initialEvent !== undefined && (!event || event.verdict === 'revoked'
    || event.exampleId !== example.id || example.assignmentId === null))) return refusal('invalid');
  const initial = await runCreativeExampleTransactionV1('readonly', (_projects, values) => rowsFrom(values));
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
  return runCreativeExampleTransactionV1<CreativeExampleWriteResultV1>('readwrite', (projects, values, store) => {
    const rows = rowsFrom(values);
    if (!rows) return refusal('corrupt-store');
    if (epoch(rows) !== epoch(initial)) return refusal('stale');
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
      const prior = rows.find((candidate): candidate is EventRow => candidate.kind === 'event'
        && candidate.projectId === example.projectId && (candidate.event.eventId === event.eventId || candidate.event.settlementId === event.settlementId));
      if (prior && (!equal(prior.event, event) || prior.assignmentId !== example.assignmentId)) return refusal('conflict');
      if (!prior) {
        newEvent = { id: key('event', example.projectId, event.eventId), kind: 'event', projectId: example.projectId,
          assignmentId: example.assignmentId!, event, revision: 1 };
        next.push(newEvent);
      }
    }
    const counted = totals(next, example.projectId);
    if (!withinQuota(counted)) return refusal('quota');
    if (!existing) store.put(row);
    if (newEvent) store.put(newEvent);
    return { code: existing && !newEvent ? 'unchanged' : 'saved', revision: existing && 'revision' in existing ? existing.revision : 1, totals: counted };
  });
}

export async function appendCreativeMemoryEventV1(projectId: string, assignmentId: string, input: CreativeMemoryEventV1): Promise<CreativeExampleWriteResultV1> {
  const event = parseCreativeMemoryEventV1(input);
  if (!event || event.verdict === 'revoked' || !creativeIdentifierIsValidV1(assignmentId)) return refusal('invalid');
  return runCreativeExampleTransactionV1<CreativeExampleWriteResultV1>('readwrite', (projects, values, store) => {
    const rows = rowsFrom(values);
    if (!rows) return refusal('corrupt-store');
    if (!projects.some((project) => project.id === projectId)) return refusal('project-missing');
    if (retired(rows, assignmentId)) return refusal('assignment-deleted');
    const example = rows.find((row): row is ExampleRow => row.kind === 'example' && row.projectId === projectId && row.example.id === event.exampleId);
    if (!example) return refusal('example-missing');
    const prior = rows.find((row): row is EventRow => row.kind === 'event' && row.projectId === projectId
      && (row.event.eventId === event.eventId || row.event.settlementId === event.settlementId));
    if (prior) return equal(prior.event, event) && prior.assignmentId === assignmentId
      ? { code: 'unchanged', revision: prior.revision, totals: totals(rows, projectId) } : refusal('conflict');
    const row: EventRow = { id: key('event', projectId, event.eventId), kind: 'event', projectId, assignmentId, event, revision: 1 };
    const counted = totals([...rows, row], projectId);
    if (!withinQuota(counted)) return refusal('quota');
    store.put(row);
    return { code: 'saved', revision: 1, totals: counted };
  });
}

export async function revokeCreativeMemorySettlementV1(projectId: string, assignmentId: string, settlementId: string): Promise<CreativeExampleWriteResultV1> {
  return runCreativeExampleTransactionV1<CreativeExampleWriteResultV1>('readwrite', (_projects, values, store) => {
    const rows = rowsFrom(values);
    if (!rows) return refusal('corrupt-store');
    const prior = rows.find((row): row is EventRow => row.kind === 'event' && row.projectId === projectId
      && row.assignmentId === assignmentId && row.event.settlementId === settlementId);
    if (!prior || prior.event.verdict === 'revoked') return { code: 'unchanged', revision: prior?.revision ?? 0, totals: totals(rows, projectId) };
    const next: EventRow = { ...prior, event: { ...prior.event, verdict: 'revoked' }, revision: prior.revision + 1 };
    store.put(next);
    return { code: 'revoked', revision: next.revision, totals: totals(rows.map((row) => row === prior ? next : row), projectId) };
  });
}

export async function loadCreativeExamplesV1(projectId: string): Promise<CreativeExampleSnapshotResultV1> {
  let capturedEpoch: string | null = null;
  const result = await runCreativeExampleTransactionV1<CreativeExampleSnapshotResultV1>('readonly', (projects, values) => {
    const rows = rowsFrom(values);
    if (!rows || !withinQuota(totals(rows, projectId))) return { code: 'refused', reason: 'corrupt-store' };
    if (!projects.some((project) => project.id === projectId)) return { code: 'refused', reason: 'project-missing' };
    capturedEpoch = epoch(rows);
    return { code: 'ready', examples: rows.filter((row): row is ExampleRow => row.kind === 'example' && row.projectId === projectId)
      .map(({ example, width, height, revision }) => ({ example, width, height, revision })),
      events: rows.filter((row): row is EventRow => row.kind === 'event' && row.projectId === projectId).map((row) => row.event),
      totals: totals(rows, projectId) };
  });
  if (result.code !== 'ready') return result;
  // A metadata row alone does not establish that the saved comparison still
  // exists. Validate one bounded image at a time before exposing influence.
  for (const entry of result.examples) {
    if (!(await readCreativeExamplePreviewV1(projectId, entry.example.id))) return { code: 'refused', reason: 'preview-unavailable' };
  }
  return runCreativeExampleTransactionV1<CreativeExampleSnapshotResultV1>('readonly', (projects, values) => {
    const rows = rowsFrom(values);
    if (!rows) return { code: 'refused', reason: 'corrupt-store' };
    if (!projects.some((project) => project.id === projectId) || epoch(rows) !== capturedEpoch) return { code: 'refused', reason: 'stale' };
    const currentEvents = rows.filter((row): row is EventRow => row.kind === 'event' && row.projectId === projectId).map((row) => row.event);
    const currentExamples = rows.filter((row): row is ExampleRow => row.kind === 'example' && row.projectId === projectId)
      .map(({ example, width, height, revision }) => ({ example, width, height, revision }));
    return equal(result.events, currentEvents) && equal(result.examples, currentExamples) ? result : { code: 'refused', reason: 'stale' };
  });
}

export async function readCreativeExamplePreviewV1(projectId: string, exampleId: string): Promise<Blob | null> {
  const capture = await runCreativeExampleTransactionV1('readonly', (projects, values) => {
    const rows = rowsFrom(values);
    if (!rows || !projects.some((project) => project.id === projectId)) return null;
    const row = rows.find((entry): entry is ExampleRow => entry.kind === 'example' && entry.projectId === projectId && entry.example.id === exampleId);
    return row ? { row, epoch: epoch(rows) } : null;
  });
  if (!capture) return null;
  try {
    if (!(await validatePreview(capture.row.blob)) || await sha256Blob(capture.row.blob) !== capture.row.example.previewDigest) return null;
  } catch { return null; }
  return runCreativeExampleTransactionV1('readonly', (_projects, values) => {
    const rows = rowsFrom(values);
    return rows && epoch(rows) === capture.epoch && rows.some((row) => row.kind === 'example'
      && row.id === capture.row.id && equal(row.example, capture.row.example)) ? capture.row.blob : null;
  });
}

export async function deleteCreativeExampleV1(projectId: string, exampleId: string): Promise<CreativeExampleWriteResultV1> {
  return runCreativeExampleTransactionV1<CreativeExampleWriteResultV1>('readwrite', (_projects, values, store) => {
    // A corrupt target is still deletable by its exact owned key. Its sibling
    // events are removed by linkage without trusting their influence grammar.
    const removed = values.filter((value) => isExactDataRecord(value) && (value.id === key('example', projectId, exampleId)
      || (value.kind === 'event' && value.projectId === projectId && isExactDataRecord(value.event) && value.event.exampleId === exampleId)));
    const rows = rowsFrom(values.filter((value) => !removed.includes(value)));
    if (!rows) return refusal('corrupt-store');
    for (const row of removed) if (isExactDataRecord(row) && typeof row.id === 'string') store.delete(row.id);
    const lifecycle = advanceLifecycle(store);
    return { code: removed.length ? 'deleted' : 'unchanged', revision: 0,
      totals: totals([...rows.filter((row) => row.kind !== 'lifecycle'), lifecycle], projectId) };
  });
}

/** Cleanup is one transaction, including the late-write fences and quota. */
async function cleanupAssignments(assignmentId: string | null): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  if (assignmentId !== null && !creativeIdentifierIsValidV1(assignmentId)) throw new Error('Invalid Assignment identity.');
  await runCreativeExampleTransactionV1('readwrite', (projects, values, store) => {
    const retiredIds = new Set<string>(assignmentId === null ? [] : [assignmentId]);
    const next: unknown[] = [];
    const writes: StoredRow[] = [];
    const deletions: string[] = [];
    for (const value of values) {
      if (!isExactDataRecord(value)) { next.push(value); continue; }
      const owned = assignmentId === null || value.assignmentId === assignmentId;
      if (!owned || value.kind === 'lifecycle' || value.kind === 'assignment-deleted') { next.push(value); continue; }
      if (creativeIdentifierIsValidV1(value.assignmentId)) retiredIds.add(value.assignmentId);
      if (value.kind === 'event' && typeof value.id === 'string') { deletions.push(value.id); continue; }
      const row = parseRow(value);
      if (row?.kind === 'example' && row.assignmentId !== null) {
        // Only a still-existing explicit project reference retains the Blob.
        if (!projects.some((project) => project.id === row.projectId)) { deletions.push(row.id); continue; }
        const detached: ExampleRow = { ...row, assignmentId: null,
          example: { ...row.example, assignmentId: null }, revision: row.revision + 1 };
        next.push(detached); writes.push(detached);
      } else if (row === null && typeof value.id === 'string') {
        // A corrupt row cannot prove a surviving explicit project reference.
        deletions.push(value.id);
      } else { next.push(value); }
    }
    for (const id of retiredIds) {
      const tombstone: AssignmentTombstone = { id: key('assignment-deleted', id), kind: 'assignment-deleted', assignmentId: id };
      if (!next.some((value) => isExactDataRecord(value) && value.id === tombstone.id)) next.push(tombstone);
      writes.push(tombstone);
    }
    const lifecycle: LifecycleRow = { id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID() };
    const final = [...next.filter((value) => !(isExactDataRecord(value) && value.kind === 'lifecycle')), lifecycle];
    const metadataBytes = final.reduce<number>((sum, value) => sum + new TextEncoder().encode(JSON.stringify(
      isExactDataRecord(value) && value.kind === 'example' ? { ...value, blob: undefined } : value,
    )).length, 0);
    if (metadataBytes > CREATIVE_EXAMPLE_LIMITS_V1.totalMetadataBytes) throw new Error('Creative cleanup metadata capacity exceeded.');
    for (const id of deletions) store.delete(id);
    for (const row of writes) store.put(row);
    store.put(lifecycle);
  });
}

/** Retain explicit project examples; release Assignment-owned suggestion events. */
export function deleteCreativeAssignmentDataV1(assignmentId: string): Promise<void> {
  return cleanupAssignments(assignmentId);
}

/** Explicit Clear Assignments also removes all companion events, including corrupt ones. */
export function clearCreativeAssignmentDataV1(): Promise<void> {
  return cleanupAssignments(null);
}
