/** Project-local intent persistence. Stored rows never grant execution or sharing authority. */
import { isExactDataRecord } from '@/lib/automation/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { LibraryProjectBriefV1 } from './types';
import { creativeContinuityMetadataUsageV1, creativeContinuityProjectIdV1, runCreativeExampleTransactionV1 } from './libraryDb';
import { inspectCreativeExampleStorageV1, loadCreativeExamplesV1, type CreativeExampleTotalsV1,
  type CreativeExampleSnapshotResultV1 } from './creativeExampleDb';

export interface ProjectContextRecordV1 {
  readonly id: string; readonly projectId: string; readonly assignmentId: string | null;
  readonly revision: number; readonly createdAt: number; readonly updatedAt: number;
  readonly payload: ProjectContextPayloadV1;
  readonly disposition: 'usable' | 'unresolved' | 'missing-reference' | 'revoked';
}
export type ProjectContextRefusalV1 = 'invalid' | 'project-missing' | 'stale' | 'quota' | 'corrupt-store'
  | 'context-paused' | 'reference-unavailable' | 'provenance-unavailable' | 'record-revoked' | 'storage-unavailable';
export type ProjectContextWriteResultV1 =
  | Readonly<{ code: 'saved' | 'unchanged' | 'deleted'; projectRevision: number; revision: number }>
  | Readonly<{ code: 'refused'; reason: ProjectContextRefusalV1 }>;
export type ProjectContextSnapshotV1 =
  | Readonly<{ code: 'ready'; projectId: string; projectRevision: number; records: readonly ProjectContextRecordV1[];
    brief: LibraryProjectBriefV1 | null; totals: CreativeExampleTotalsV1; paused: boolean }>
  | Readonly<{ code: 'refused'; reason: ProjectContextRefusalV1 }>;
export interface SaveProjectContextRecordV1 {
  readonly projectId: string; readonly id: string; readonly assignmentId: string | null;
  readonly expectedProjectRevision: number; readonly expectedRevision: number | null;
  readonly payload: ProjectContextPayloadV1;
}

interface StoredContext {
  id: string; kind: 'context-record'; recordId: string; projectId: string; assignmentId: string | null;
  exampleId: string | null; revision: number; createdAt: number; updatedAt: number; payload: ProjectContextPayloadV1;
}
interface ParsedContext { records: StoredContext[]; revision: number; revoked: Set<string>; paused: boolean }
type ReadyExamples = Extract<CreativeExampleSnapshotResultV1, { code: 'ready' }>;
const key = (projectId: string, recordId: string) => JSON.stringify(['context', projectId, recordId]);
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
const refused = (reason: ProjectContextRefusalV1): Extract<ProjectContextWriteResultV1, { code: 'refused' }> => ({ code: 'refused', reason });
const ownerExample = (payload: ProjectContextPayloadV1) => payload.kind === 'direction' || 'origin' in payload && payload.origin === 'compared' ? payload.reference.exampleId : null;
const canonicalBudget = { maxDepth: 20, maxNodes: 65_536, maxStringCodeUnits: 64 * 1024, maxUtf8Bytes: 2 * 1024 * 1024 };
const same = (a: unknown, b: unknown) => canonicalStableJson(a, canonicalBudget) === canonicalStableJson(b, canonicalBudget);

function parseContext(values: readonly unknown[], projectId: string): ParsedContext | null {
  const usage = creativeContinuityMetadataUsageV1(values, projectId);
  if (!Number.isFinite(usage.totalBytes)) return null;
  const result: ParsedContext = { records: [], revision: 1, revoked: new Set(), paused: false };
  for (const value of values) {
    if (!isExactDataRecord(value)) return null;
    if (value.id === 'lifecycle') { result.paused ||= value.contextClosed === true; continue; }
    if (typeof value.id !== 'string' || creativeContinuityProjectIdV1(value.id) !== projectId) continue;
    if (value.id === JSON.stringify(['context-closed', projectId])) { result.paused = true; continue; }
    if (value.id === key(projectId, 'state')) {
      if (!exact(value, ['id', 'kind', 'projectId', 'revision']) || value.kind !== 'context-state' || !positive(value.revision)) return null;
      result.revision = value.revision; continue;
    }
    const parts: unknown = JSON.parse(value.id);
    if (Array.isArray(parts) && parts[0] === 'context-revoked') {
      if (!exact(value, ['id', 'projectId'])) return null;
      result.revoked.add(String(parts[2])); continue;
    }
    const payload = parseProjectContextPayloadV1(value.payload);
    if (!exact(value, ['id', 'kind', 'recordId', 'projectId', 'assignmentId', 'exampleId', 'revision', 'createdAt', 'updatedAt', 'payload'])
      || value.kind !== 'context-record' || !validId(value.recordId) || value.recordId === 'state'
      || value.id !== key(projectId, value.recordId) || !(value.assignmentId === null || validId(value.assignmentId))
      || !payload || value.exampleId !== ownerExample(payload) || !positive(value.revision)
      || !positive(value.createdAt) || !positive(value.updatedAt) || value.updatedAt < value.createdAt) return null;
    result.records.push({ id: value.id, kind: 'context-record', recordId: value.recordId, projectId,
      assignmentId: value.assignmentId, exampleId: value.exampleId as string | null, revision: value.revision,
      createdAt: value.createdAt, updatedAt: value.updatedAt, payload });
  }
  if (result.records.length > 24 || result.records.filter(row => row.payload.kind === 'direction').length > 3
    || result.records.filter(row => row.payload.kind === 'unresolved-choice').length > 3) return null;
  return result;
}

function disposition(payload: ProjectContextPayloadV1, examples: ReadyExamples): ProjectContextRecordV1['disposition'] {
  const reference = payload.reference;
  const example = reference && examples.examples.find(row => row.example.id === reference.exampleId
    && row.example.previewDigest === reference.previewDigest);
  if (reference && !example) return 'missing-reference';
  if (payload.kind === 'unresolved-choice' || payload.kind === 'veto' && payload.origin === 'written') return 'unresolved';
  if (payload.kind === 'direction') return 'usable';
  if (examples.memoryPaused) return 'revoked';
  const event = examples.events.find(event => event.eventId === payload.eventId && event.settlementId === payload.settlementId
    && event.sourceDigest === payload.sourceDigest && event.exampleId === payload.reference.exampleId && event.comparedProperty === 'temperature');
  return event?.verdict === (payload.kind === 'preference' ? 'support' : 'contradiction') ? 'usable' : 'revoked';
}

/** Reopening is inspection only. Reference pixels are checked by the existing bounded reader. */
export async function loadProjectContextV1(projectId: string): Promise<ProjectContextSnapshotV1> {
  if (!validId(projectId)) return refused('invalid');
  try {
    const checked = await loadCreativeExamplesV1(projectId);
    if (checked.code !== 'ready') return refused(checked.reason === 'project-missing' ? 'project-missing' : 'reference-unavailable');
    return await runCreativeExampleTransactionV1('readonly', (projects, values, _store, continuity) => {
      const examples = inspectCreativeExampleStorageV1(projectId, projects, values, continuity);
      const parsed = parseContext(continuity, projectId);
      if (!parsed || examples.code !== 'ready') return refused('corrupt-store');
      if (!same(checked, examples)) return refused('stale');
      const project = projects.find(project => project.id === projectId);
      if (!project) return refused('project-missing');
      return { code: 'ready', projectId, projectRevision: parsed.revision, brief: project.brief ?? null,
        totals: examples.totals, paused: parsed.paused, records: parsed.records.map(row => ({
          id: row.recordId, projectId, assignmentId: row.assignmentId, revision: row.revision,
          createdAt: row.createdAt, updatedAt: row.updatedAt, payload: row.payload,
          disposition: parsed.paused || parsed.revoked.has(row.recordId) ? 'revoked' : disposition(row.payload, examples),
        })) };
    });
  } catch { return refused('storage-unavailable'); }
}

/** Explicit project-scoped save; compared provenance must already be durably witnessed. */
export async function saveProjectContextRecordV1(input: SaveProjectContextRecordV1): Promise<ProjectContextWriteResultV1> {
  const payload = parseProjectContextPayloadV1(input.payload);
  if (!validId(input.projectId) || !validId(input.id) || input.id === 'state' || !payload
    || !(input.assignmentId === null || validId(input.assignmentId)) || !positive(input.expectedProjectRevision)
    || !(input.expectedRevision === null || positive(input.expectedRevision))) return refused('invalid');
  // Copy caller data before crossing an await; later caller mutation cannot broaden the save.
  const request = { ...input, payload };
  try {
    const checked = await loadCreativeExamplesV1(request.projectId);
    if (checked.code !== 'ready') return refused(checked.reason === 'project-missing' ? 'project-missing' : 'reference-unavailable');
    return await runCreativeExampleTransactionV1('readwrite', (projects, values, _store, continuity, store) => {
      if (!projects.some(project => project.id === request.projectId)) return refused('project-missing');
      const examples = inspectCreativeExampleStorageV1(request.projectId, projects, values, continuity);
      const parsed = parseContext(continuity, request.projectId);
      if (examples.code !== 'ready' || !parsed) return refused('corrupt-store');
      if (!same(checked, examples) || parsed.revision !== request.expectedProjectRevision) return refused('stale');
      if (parsed.paused) return refused('context-paused');
      if (parsed.revoked.has(request.id)) return refused('record-revoked');
      if (request.assignmentId !== null && values.some(value => isExactDataRecord(value)
        && value.kind === 'assignment-deleted' && value.assignmentId === request.assignmentId)) return refused('record-revoked');
      const status = disposition(payload, examples);
      if (status === 'missing-reference') return refused('reference-unavailable');
      if (status === 'revoked') return refused('provenance-unavailable');
      if ('origin' in payload && payload.origin === 'compared' && !values.some(value => isExactDataRecord(value)
        && value.kind === 'event' && value.projectId === request.projectId && value.assignmentId === request.assignmentId
        && isExactDataRecord(value.event) && value.event.eventId === payload.eventId)) return refused('provenance-unavailable');
      const before = parsed.records.find(row => row.recordId === request.id);
      if ((before?.revision ?? null) !== request.expectedRevision) return refused('stale');
      if (before && same(before.payload, payload) && before.assignmentId === request.assignmentId) {
        return { code: 'unchanged', revision: before.revision, projectRevision: parsed.revision };
      }
      const now = Date.now();
      const revision = (before?.revision ?? 0) + 1;
      const projectRevision = parsed.revision + 1;
      if (!positive(revision) || !positive(projectRevision)) return refused('quota');
      const row: StoredContext = { id: key(request.projectId, request.id), kind: 'context-record', recordId: request.id,
        projectId: request.projectId, assignmentId: request.assignmentId, exampleId: ownerExample(payload),
        revision, createdAt: before?.createdAt ?? now, updatedAt: Math.max(now, before?.updatedAt ?? now), payload };
      const state = { id: key(request.projectId, 'state'), kind: 'context-state', projectId: request.projectId, revision: projectRevision };
      const after = [...continuity.filter(value => isExactDataRecord(value) && value.id !== row.id && value.id !== state.id), row, state];
      if (!after.some(value => isExactDataRecord(value) && value.id === 'lifecycle')) after.push({ id: 'lifecycle', epoch: crypto.randomUUID() });
      if (!parseContext(after, request.projectId)
        || inspectCreativeExampleStorageV1(request.projectId, projects, values, after).code !== 'ready') return refused('quota');
      store.put(row); store.put(state);
      if (!continuity.some(value => isExactDataRecord(value) && value.id === 'lifecycle')) store.put(after[after.length - 1]);
      return { code: 'saved', revision, projectRevision };
    });
  } catch { return refused('storage-unavailable'); }
}

/** Delete destroys the saved record. Removing it from an Assignment is a separate in-memory action. */
export async function deleteProjectContextRecordV1(input: Readonly<{
  projectId: string; id: string; expectedProjectRevision: number; expectedRevision: number;
}>): Promise<ProjectContextWriteResultV1> {
  if (!validId(input.projectId) || !validId(input.id) || input.id === 'state'
    || !positive(input.expectedProjectRevision) || !positive(input.expectedRevision)) return refused('invalid');
  const request = { ...input };
  try {
    return await runCreativeExampleTransactionV1('readwrite', (projects, values, _store, continuity, store) => {
      if (!projects.some(project => project.id === request.projectId)) return refused('project-missing');
      const parsed = parseContext(continuity, request.projectId);
      if (!parsed) return refused('corrupt-store');
      if (parsed.revision !== request.expectedProjectRevision) return refused('stale');
      const row = parsed.records.find(row => row.recordId === request.id);
      if (!row) return { code: 'unchanged', projectRevision: parsed.revision, revision: 0 };
      if (row.revision !== request.expectedRevision) return refused('stale');
      const projectRevision = parsed.revision + 1;
      if (!positive(projectRevision)) return refused('quota');
      const state = { id: key(request.projectId, 'state'), kind: 'context-state', projectId: request.projectId, revision: projectRevision };
      const tombstone = { id: JSON.stringify(['context-revoked', request.projectId, request.id]), projectId: request.projectId };
      const after = [...continuity.filter(value => isExactDataRecord(value) && value.id !== row.id && value.id !== state.id), state, tombstone];
      if (inspectCreativeExampleStorageV1(request.projectId, projects, values, after).code !== 'ready') return refused('quota');
      store.delete(row.id); store.put(state); store.put(tombstone);
      return { code: 'deleted', projectRevision, revision: row.revision };
    });
  } catch { return refused('storage-unavailable'); }
}
