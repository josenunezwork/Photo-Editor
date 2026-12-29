/** Project-local intent persistence. Stored rows never grant execution or sharing authority. */
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { parseCreativeProjectExampleV1 } from '@/lib/automation/agent/creative/memoryEvents';
import { isExactDataRecord } from '@/lib/automation/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { deleteProjectImageSetRows } from './sharedImageQuota';
import { deleteProjectImageCollectionRows, imageCollectionIdFromKey, imageCollectionProjectIdFromKey, type ImageCollectionRows } from './imageCollectionSchema';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { digestProjectContextManifestV1, digestProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { ContextDependencyV1, ProjectContextManifestV1, ProjectContextMaterialV1, ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseProjectContextMaterialV1, parseProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { LibraryProject, LibraryProjectBriefV1 } from './types';
import { CREATIVE_CONTINUITY_OWNED_PREVIEW_PREFIX_V1, CREATIVE_CONTINUITY_PROJECT_LIFECYCLE_ID_V1, createCreativeCompanionAccountingV1,
  creativeContinuityKeyV1, creativeContinuityProjectEpochV1, creativeContinuityReservedRecordIdV1 } from './creativeCompanionActions';
import { creativeCompanionProjectIdV1, creativeContinuityJsonBytes, creativeContinuityProjectIdV1, imageMethodProjectId,
  pushProjectDocumentVersionIfCapacityV1, runCreativeExampleTransactionV1 } from './libraryDb';
import { commitPreparedCreativeExampleSaveV1, prepareCreativeExampleSaveV1, inspectCreativeExampleStorageV1, loadCreativeExamplesV1, type CreativeExampleTotalsV1,
  type CreativeExampleSnapshotResultV1 } from './creativeExampleDb';

const { creativeContinuityMetadataUsageV1 } = createCreativeCompanionAccountingV1({
  continuityProjectId: creativeContinuityProjectIdV1,
  jsonBytes: creativeContinuityJsonBytes,
});

export interface ProjectContextRecordV1 {
  readonly id: string; readonly projectId: string; readonly assignmentId: string | null;
  readonly revision: number; readonly createdAt: number; readonly updatedAt: number;
  readonly payload: ProjectContextPayloadV1;
  readonly disposition: 'usable' | 'unresolved' | 'missing-reference' | 'revoked';
  /** True only when deleting this record would also destroy its preview bytes. */
  readonly ownsPreview?: boolean;
}
export type ProjectContextRefusalV1 = 'invalid' | 'project-missing' | 'stale' | 'quota' | 'corrupt-store'
  | 'context-paused' | 'reference-unavailable' | 'provenance-unavailable' | 'record-revoked' | 'storage-unavailable';
/**
 * What actually happened to the record's preview bytes. `retained-not-owned` is a
 * direction that named an existing example; `retained-shared` is an owned preview
 * another reference, event or explicit standalone save has since claimed.
 */
export type ProjectContextPreviewDispositionV1 = 'none' | 'deleted' | 'retained-shared' | 'retained-not-owned';
export type ProjectContextWriteResultV1 =
  | Readonly<{ code: 'saved' | 'unchanged'; projectRevision: number; revision: number }>
  | Readonly<{ code: 'deleted'; projectRevision: number; revision: number; preview: ProjectContextPreviewDispositionV1 }>
  | Readonly<{ code: 'refused'; reason: ProjectContextRefusalV1 }>;
/** Content-free per-project fence left behind by Forget; never a copy of what was removed. */
export interface ProjectContextFenceV1 { readonly epoch: string; readonly revision: number }
/** Counts of non-context project items that Forget also deletes. */
export interface ProjectContextForgetScopeV1 {
  readonly looks: number; readonly deletedLooks: number; readonly photoSets: number;
}
export type ProjectContextSnapshotV1 =
  | Readonly<{ code: 'ready'; projectId: string; projectRevision: number; records: readonly ProjectContextRecordV1[];
    brief: LibraryProjectBriefV1 | null; totals: CreativeExampleTotalsV1; paused: boolean;
    /** Optional so existing fixtures outside CP12 stay valid; the real reader always supplies it. */
    fence?: ProjectContextFenceV1 | null;
    /** Saved context record ids of this project whose stored shape this version cannot read; never auto-deleted. */
    unreadableRecordIds?: readonly string[];
    /** Counts of saved looks, Recently Deleted looks, and photo sets that Forget also deletes. */
    forgetScope?: ProjectContextForgetScopeV1 }>
  | Readonly<{ code: 'refused'; reason: ProjectContextRefusalV1 }>;
export interface ProjectContextForgetCountsV1 {
  readonly records: number; readonly previews: number; readonly events: number;
  readonly unreadableRecords?: number;
  readonly looks?: number; readonly deletedLooks?: number; readonly photoSets?: number;
}
export type ProjectContextForgetResultV1 =
  | Readonly<{ code: 'forgotten'; projectRevision: number; fence: ProjectContextFenceV1; removed: ProjectContextForgetCountsV1 }>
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
/**
 * Exclusive ownership of a preview created by Save Direction. It is a claim, not
 * a permission: every field is re-checked against the actual example row before
 * a single byte is deleted.
 */
interface OwnedPreviewClaim {
  id: string; kind: 'context-owned-preview'; projectId: string; assignmentId: string | null;
  recordId: string; exampleId: string; exampleRevision: number; previewDigest: string;
}
interface UnreadableContextRow { id: string; recordId: string; exampleId: string | null }
interface ParsedContext {
  records: StoredContext[]; unreadable: UnreadableContextRow[]; revision: number; revoked: Set<string>; paused: boolean;
  claims: OwnedPreviewClaim[]; shared: Set<string>; fence: ProjectContextFenceV1 | null;
}
type ReadyExamples = Extract<CreativeExampleSnapshotResultV1, { code: 'ready' }>;
const key = (projectId: string, recordId: string) => creativeContinuityKeyV1(projectId, recordId);
const claimKey = (projectId: string, exampleId: string) => key(projectId, `${CREATIVE_CONTINUITY_OWNED_PREVIEW_PREFIX_V1}${exampleId}`);
const exampleKey = (projectId: string, exampleId: string) => JSON.stringify(['example', projectId, exampleId]);
const digest64 = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value);
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
const refused = (reason: ProjectContextRefusalV1): Extract<ProjectContextWriteResultV1, { code: 'refused' }> => ({ code: 'refused', reason });
const ownerExample = (payload: ProjectContextPayloadV1) => payload.kind === 'direction' || 'origin' in payload && payload.origin === 'compared' ? payload.reference.exampleId : null;
const canonicalBudget = { maxDepth: 20, maxNodes: 65_536, maxStringCodeUnits: 64 * 1024, maxUtf8Bytes: 2 * 1024 * 1024 };
const same = (a: unknown, b: unknown) => canonicalStableJson(a, canonicalBudget) === canonicalStableJson(b, canonicalBudget);

/**
 * Cross-tab context hints (ADR 0083, CP3 §5). A hint carries no authority and no
 * content: it names a project whose stored context just changed so an interested
 * owner re-reads the authoritative revision for itself. Losing a hint is never a
 * correctness failure — publication, dispatch and continuation each revalidate
 * inside their own transaction regardless.
 *
 * The channel belongs to the listeners: it is opened by the first subscriber and
 * closed with the last, so a process with no mounted context owner opens no
 * channel and holds nothing open. A writer therefore broadcasts only while it is
 * itself observing, which is exactly the mounted Context case; a headless writer
 * still notifies every in-process listener.
 */
const CREATIVE_CONTEXT_HINT_CHANNEL_V1 = PROCESS_RESOURCE_NAMES.creativeContext;
const CREATIVE_CONTEXT_HINT_MESSAGE_V1 = 'project-context-changed-v1';
export type ProjectContextChangedListenerV1 = (projectId: string) => void;
const contextHintListeners = new Set<ProjectContextChangedListenerV1>();
let contextHintChannel: BroadcastChannel | null = null;

function deliverProjectContextChangedV1(projectId: string): void {
  if (!validId(projectId)) return;
  // Copy first: a listener may unsubscribe itself while being notified.
  for (const listener of [...contextHintListeners]) {
    try { listener(projectId); } catch { /* One owner's failure cannot silence its peers. */ }
  }
}

/** Observe hints for any project. The listener must re-read storage; it is given no state. */
export function subscribeProjectContextChangedV1(listener: ProjectContextChangedListenerV1): () => void {
  contextHintListeners.add(listener);
  if (!contextHintChannel && typeof BroadcastChannel === 'function') {
    try {
      const channel = new BroadcastChannel(scopedResourceName(CREATIVE_CONTEXT_HINT_CHANNEL_V1));
      channel.onmessage = (event: MessageEvent<unknown>) => {
        const data: unknown = event.data;
        if (isExactDataRecord(data) && data.version === CREATIVE_CONTEXT_HINT_MESSAGE_V1 && typeof data.projectId === 'string') {
          deliverProjectContextChangedV1(data.projectId);
        }
      };
      contextHintChannel = channel;
    } catch { contextHintChannel = null; }
  }
  return () => {
    contextHintListeners.delete(listener);
    if (contextHintListeners.size > 0) return;
    try { contextHintChannel?.close(); } catch { /* An already-closed channel is still closed. */ }
    contextHintChannel = null;
  };
}

function announceProjectContextChangedV1(projectId: string): void {
  deliverProjectContextChangedV1(projectId);
  if (!validId(projectId)) return;
  try { contextHintChannel?.postMessage({ version: CREATIVE_CONTEXT_HINT_MESSAGE_V1, projectId }); }
  catch { /* A hint that cannot leave this tab is still only a hint. */ }
}

/** Counts this project's saved looks, Recently Deleted looks, and photo sets using the same keys Forget deletes. */
function countProjectForgetScope(
  projectId: string,
  methods: readonly unknown[],
  collections?: ImageCollectionRows,
): ProjectContextForgetScopeV1 {
  const savedLooks = new Set<string>();
  let deletedLooks = 0;
  for (const value of methods) {
    if (!isExactDataRecord(value) || typeof value.id !== 'string' || imageMethodProjectId(value.id) !== projectId) continue;
    try {
      const parts: unknown = JSON.parse(value.id);
      if (!Array.isArray(parts) || parts.length !== 4 || parts[1] !== projectId || typeof parts[2] !== 'string') continue;
      if (parts[0] === 'image-method' || parts[0] === 'image-role-method') savedLooks.add(`${parts[0]}:${parts[2]}`);
      else if (parts[0] === 'image-method-deleted') deletedLooks += 1;
    } catch { /* Non-JSON keys are already ignored by imageMethodProjectId. */ }
  }
  const photoSets = new Set<string>();
  if (collections) {
    for (const rows of [collections.headers, collections.items, collections.sources, collections.spool]) {
      for (const value of rows) {
        if (!isExactDataRecord(value) || imageCollectionProjectIdFromKey(value.id) !== projectId) continue;
        const collectionId = imageCollectionIdFromKey(value.id);
        if (collectionId !== null) photoSets.add(collectionId);
      }
    }
  }
  return { looks: savedLooks.size, deletedLooks, photoSets: photoSets.size };
}

function parseContext(values: readonly unknown[], projectId: string): ParsedContext | null {
  const usage = creativeContinuityMetadataUsageV1(values, projectId);
  if (!Number.isFinite(usage.totalBytes)) return null;
  const result: ParsedContext = { records: [], unreadable: [], revision: 1, revoked: new Set(), paused: false, claims: [], shared: new Set(), fence: null };
  let stateRevision = 1;
  for (const value of values) {
    if (!isExactDataRecord(value)) return null;
    if (value.id === 'lifecycle') { result.paused ||= value.contextClosed === true; continue; }
    if (typeof value.id !== 'string' || creativeContinuityProjectIdV1(value.id) !== projectId) continue;
    if (value.id === JSON.stringify(['context-closed', projectId])) { result.paused = true; continue; }
    if (value.id === key(projectId, 'state')) {
      if (!exact(value, ['id', 'kind', 'projectId', 'revision']) || value.kind !== 'context-state' || !positive(value.revision)) return null;
      stateRevision = value.revision; continue;
    }
    if (value.id === key(projectId, CREATIVE_CONTINUITY_PROJECT_LIFECYCLE_ID_V1)) {
      // Forget's content-free fence. Its revision is the project's monotonic
      // floor, so a ticket or expectation from before Forget can never match again.
      if (!exact(value, ['id', 'kind', 'projectId', 'epoch', 'revision']) || value.kind !== 'context-lifecycle'
        || !uuid(value.epoch) || !positive(value.revision)) return null;
      result.fence = { epoch: value.epoch, revision: value.revision }; continue;
    }
    const parts: unknown = JSON.parse(value.id);
    if (Array.isArray(parts) && parts[0] === 'context-revoked') {
      if (!exact(value, ['id', 'projectId'])) return null;
      result.revoked.add(String(parts[2])); continue;
    }
    if (Array.isArray(parts) && typeof parts[2] === 'string' && parts[2].startsWith(CREATIVE_CONTINUITY_OWNED_PREVIEW_PREFIX_V1)) {
      if (value.kind === 'context-shared-preview') {
        // Durable negative evidence: an explicit independent save happened here,
        // so no direction may ever destroy these bytes as its own preview again.
        if (!exact(value, ['id', 'kind', 'projectId', 'assignmentId', 'exampleId']) || value.assignmentId !== null
          || !validId(value.exampleId) || value.id !== claimKey(projectId, value.exampleId)) return null;
        result.shared.add(value.exampleId); continue;
      }
      if (!exact(value, ['id', 'kind', 'projectId', 'assignmentId', 'recordId', 'exampleId', 'exampleRevision', 'previewDigest'])
        || value.kind !== 'context-owned-preview' || !validId(value.recordId) || creativeContinuityReservedRecordIdV1(value.recordId)
        || !(value.assignmentId === null || validId(value.assignmentId)) || !validId(value.exampleId)
        || value.id !== claimKey(projectId, value.exampleId) || !positive(value.exampleRevision) || !digest64(value.previewDigest)) return null;
      result.claims.push({ id: value.id, kind: 'context-owned-preview', projectId, assignmentId: value.assignmentId,
        recordId: value.recordId, exampleId: value.exampleId, exampleRevision: value.exampleRevision, previewDigest: value.previewDigest });
      continue;
    }
    const payload = parseProjectContextPayloadV1(value.payload);
    const validV1 = exact(value, ['id', 'kind', 'recordId', 'projectId', 'assignmentId', 'exampleId', 'revision', 'createdAt', 'updatedAt', 'payload'])
      && value.kind === 'context-record' && validId(value.recordId) && value.recordId !== 'state'
      && value.id === key(projectId, value.recordId) && (value.assignmentId === null || validId(value.assignmentId))
      && payload !== null && value.exampleId === ownerExample(payload) && positive(value.revision)
      && positive(value.createdAt) && positive(value.updatedAt) && value.updatedAt >= value.createdAt;
    if (!validV1) {
      // A record of a newer shape still belongs to this project without locking out
      // readable records, Delete or Forget. It is counted, named, and never auto-deleted.
      const recordId = Array.isArray(parts) && parts.length === 3 && parts[0] === 'context' && typeof parts[2] === 'string'
        ? parts[2] : null;
      if (!recordId || !validId(recordId) || creativeContinuityReservedRecordIdV1(recordId)) return null;
      const exampleId = typeof value.exampleId === 'string' ? value.exampleId
        : isExactDataRecord(value.payload) && isExactDataRecord(value.payload.reference)
          && typeof value.payload.reference.exampleId === 'string' ? value.payload.reference.exampleId : null;
      result.unreadable.push({ id: value.id, recordId, exampleId });
      continue;
    }
    result.records.push({ id: value.id, kind: 'context-record', recordId: value.recordId as string, projectId,
      assignmentId: value.assignmentId as string | null, exampleId: value.exampleId as string | null, revision: value.revision as number,
      createdAt: value.createdAt as number, updatedAt: value.updatedAt as number, payload });
  }
  // Later writes preserve Forget's floor rather than restarting the project at 1.
  result.revision = Math.max(stateRevision, result.fence?.revision ?? 1);
  if (result.records.length > 24 || result.records.filter(row => row.payload.kind === 'direction').length > 3
    || result.records.filter(row => row.payload.kind === 'unresolved-choice').length > 3
    || result.claims.length > 3 || result.shared.size > 3
    || new Set(result.claims.map(claim => claim.recordId)).size !== result.claims.length) return null;
  return result;
}

/**
 * Currentness for one project must not read unrelated global usage: combined
 * quota totals move whenever any other project writes or is forgotten, and
 * treating that as a change stales this project's live ticket for no reason.
 * Quota enforcement itself stays combined and is untouched.
 */
function projectScopedExamples(examples: ReadyExamples) {
  return { examples: examples.examples, events: examples.events, memoryPaused: examples.memoryPaused,
    totals: { projectExamples: examples.totals.projectExamples, projectEvents: examples.totals.projectEvents,
      projectMetadataBytes: examples.totals.projectMetadataBytes } };
}

/**
 * True only when this record's own claim still matches the actual example row and
 * nothing else independently owns those pixels. Anything short of that preserves
 * the bytes; a preserved preview is reported, never silently dropped.
 */
function exclusivelyOwnedPreview(parsed: ParsedContext, recordId: string, projectId: string,
  values: readonly unknown[]): OwnedPreviewClaim | null {
  const claim = parsed.claims.find(candidate => candidate.recordId === recordId);
  if (!claim) return null;
  // Another saved record (readable or unreadable) naming the same example is an independent reference.
  if (parsed.records.some(row => row.recordId !== recordId && row.payload.reference?.exampleId === claim.exampleId)) return null;
  if (parsed.unreadable.some(row => row.exampleId === claim.exampleId)) return null;
  // A witnessed comparison is independent evidence about the same image.
  if (values.some(value => isExactDataRecord(value) && value.kind === 'event' && value.projectId === projectId
    && isExactDataRecord(value.event) && value.event.exampleId === claim.exampleId)) return null;
  const row = values.find(value => isExactDataRecord(value) && value.id === exampleKey(projectId, claim.exampleId));
  if (!isExactDataRecord(row) || row.revision !== claim.exampleRevision
    || !isExactDataRecord(row.example) || row.example.previewDigest !== claim.previewDigest) return null;
  return claim;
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
    return await runCreativeExampleTransactionV1('readonly', (projects, values, _store, continuity, _continuityStore, methods, _methodStore, _quotaRows, _quotaStore, collections) => {
      const examples = inspectCreativeExampleStorageV1(projectId, projects, values, continuity);
      const parsed = parseContext(continuity, projectId);
      if (!parsed || examples.code !== 'ready') return refused('corrupt-store');
      if (!same(projectScopedExamples(checked), projectScopedExamples(examples))) return refused('stale');
      const project = projects.find(project => project.id === projectId);
      if (!project) return refused('project-missing');
      return { code: 'ready', projectId, projectRevision: parsed.revision, brief: project.brief ?? null,
        totals: examples.totals, paused: parsed.paused, fence: parsed.fence,
        unreadableRecordIds: Object.freeze(parsed.unreadable.map(row => row.recordId).sort()),
        forgetScope: Object.freeze(countProjectForgetScope(projectId, methods, collections?.rows)),
        records: parsed.records.map(row => ({
          id: row.recordId, projectId, assignmentId: row.assignmentId, revision: row.revision,
          createdAt: row.createdAt, updatedAt: row.updatedAt, payload: row.payload,
          ownsPreview: exclusivelyOwnedPreview(parsed, row.recordId, projectId, values) !== null,
          disposition: parsed.paused || parsed.revoked.has(row.recordId) ? 'revoked' : disposition(row.payload, examples),
        })) };
    }, true);
  } catch { return refused('storage-unavailable'); }
}

/** Explicit project-scoped save; compared provenance must already be durably witnessed. */
export async function saveProjectContextRecordV1(input: SaveProjectContextRecordV1): Promise<ProjectContextWriteResultV1> {
  const payload = parseProjectContextPayloadV1(input.payload);
  if (!validId(input.projectId) || !validId(input.id) || creativeContinuityReservedRecordIdV1(input.id) || !payload
    || !(input.assignmentId === null || validId(input.assignmentId)) || !positive(input.expectedProjectRevision)
    || !(input.expectedRevision === null || positive(input.expectedRevision))) return refused('invalid');
  // Copy caller data before crossing an await; later caller mutation cannot broaden the save.
  const request = { ...input, payload };
  try {
    const checked = await loadCreativeExamplesV1(request.projectId);
    if (checked.code !== 'ready') return refused(checked.reason === 'project-missing' ? 'project-missing' : 'reference-unavailable');
    const result = await runCreativeExampleTransactionV1<ProjectContextWriteResultV1>('readwrite', (projects, values, _store, continuity, store) => {
      if (!projects.some(project => project.id === request.projectId)) return refused('project-missing');
      const examples = inspectCreativeExampleStorageV1(request.projectId, projects, values, continuity);
      const parsed = parseContext(continuity, request.projectId);
      if (examples.code !== 'ready' || !parsed) return refused('corrupt-store');
      if (!same(projectScopedExamples(checked), projectScopedExamples(examples))
        || parsed.revision !== request.expectedProjectRevision) return refused('stale');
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
      if (parsed.unreadable.some(row => row.recordId === request.id)) return refused('corrupt-store');
      const before = parsed.records.find(row => row.recordId === request.id);
      if ((before?.revision ?? null) !== request.expectedRevision) return refused('stale');
      if (!before && parsed.records.length + parsed.unreadable.length >= 24) return refused('quota');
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
    if (result.code === 'saved') announceProjectContextChangedV1(request.projectId);
    return result;
  } catch { return refused('storage-unavailable'); }
}

/**
 * Delete destroys the saved record. Removing it from an Assignment is a separate
 * in-memory action. A preview this record exclusively owns is destroyed in the
 * same transaction; a shared or foreign preview is preserved and reported as
 * preserved. This is never the Delete Reference cascade under another name.
 */
export async function deleteProjectContextRecordV1(input: Readonly<{
  projectId: string; id: string; expectedProjectRevision: number; expectedRevision: number;
}>): Promise<ProjectContextWriteResultV1> {
  if (!validId(input.projectId) || !validId(input.id) || creativeContinuityReservedRecordIdV1(input.id)
    || !positive(input.expectedProjectRevision) || !positive(input.expectedRevision)) return refused('invalid');
  const request = { ...input };
  try {
    const result = await runCreativeExampleTransactionV1<ProjectContextWriteResultV1>('readwrite', (projects, values, exampleStore, continuity, store) => {
      if (!projects.some(project => project.id === request.projectId)) return refused('project-missing');
      const parsed = parseContext(continuity, request.projectId);
      if (!parsed) return refused('corrupt-store');
      const beforeExamples = inspectCreativeExampleStorageV1(request.projectId, projects, values, continuity);
      if (parsed.revision !== request.expectedProjectRevision) return refused('stale');
      if (parsed.unreadable.some(row => row.recordId === request.id)) return refused('corrupt-store');
      const row = parsed.records.find(row => row.recordId === request.id);
      if (!row) return { code: 'unchanged', projectRevision: parsed.revision, revision: 0 };
      if (row.revision !== request.expectedRevision) return refused('stale');
      const projectRevision = parsed.revision + 1;
      if (!positive(projectRevision)) return refused('quota');
      const claim = parsed.claims.find(candidate => candidate.recordId === request.id);
      const exclusive = exclusivelyOwnedPreview(parsed, request.id, request.projectId, values);
      const reference = row.payload.reference;
      const preview: ProjectContextPreviewDispositionV1 = exclusive ? 'deleted'
        : !reference ? 'none'
          : claim || parsed.shared.has(reference.exampleId) ? 'retained-shared' : 'retained-not-owned';
      const state = { id: key(request.projectId, 'state'), kind: 'context-state', projectId: request.projectId, revision: projectRevision };
      const tombstone = { id: JSON.stringify(['context-revoked', request.projectId, request.id]), projectId: request.projectId };
      const dropped = new Set([row.id, state.id, ...(claim ? [claim.id] : [])]);
      const after = [...continuity.filter(value => isExactDataRecord(value) && !dropped.has(value.id as string)), state, tombstone];
      // Deleting an owned preview must not rotate the global example epoch: that
      // is what would stale every other project's live context.
      const remainingExamples = exclusive
        ? values.filter(value => !(isExactDataRecord(value) && value.id === exampleKey(request.projectId, exclusive.exampleId)))
        : values;
      const afterExamples = inspectCreativeExampleStorageV1(request.projectId, projects, remainingExamples, after);
      if (afterExamples.code !== 'ready') {
        return refused(beforeExamples.code !== 'ready'
          ? (beforeExamples.reason === 'project-missing' ? 'project-missing' : 'corrupt-store')
          : 'quota');
      }
      store.delete(row.id);
      if (claim) store.delete(claim.id);
      if (exclusive) exampleStore.delete(exampleKey(request.projectId, exclusive.exampleId));
      store.put(state); store.put(tombstone);
      return { code: 'deleted', projectRevision, revision: row.revision, preview };
    });
    if (result.code === 'deleted') announceProjectContextChangedV1(request.projectId);
    return result;
  } catch { return refused('storage-unavailable'); }
}

/**
 * Forget this project's companion context. Photos, versions, the project record
 * and the explicit standing brief are preserved; a content-free per-project fence
 * with a monotonic revision floor is retained so nothing written before Forget can
 * be treated as current again. Neither global epoch rotates, so no other project
 * is invalidated by one project's Forget.
 */
export async function forgetProjectContextV1(input: Readonly<{
  projectId: string; expectedProjectRevision: number;
}>): Promise<ProjectContextForgetResultV1> {
  if (!validId(input.projectId) || !positive(input.expectedProjectRevision)) return { code: 'refused', reason: 'invalid' };
  const request = { ...input };
  try {
    const result = await runCreativeExampleTransactionV1<ProjectContextForgetResultV1>('readwrite', (projects, values, exampleStore, continuity, store, methods, methodStore, quotaRows, quotaStore, collections) => {
      if (!projects.some(project => project.id === request.projectId)) return { code: 'refused', reason: 'project-missing' };
      const parsed = parseContext(continuity, request.projectId);
      if (!parsed) return { code: 'refused', reason: 'corrupt-store' };
      const beforeExamples = inspectCreativeExampleStorageV1(request.projectId, projects, values, continuity);
      if (parsed.revision !== request.expectedProjectRevision) return { code: 'refused', reason: 'stale' };
      const projectRevision = parsed.revision + 1;
      if (!positive(projectRevision)) return { code: 'refused', reason: 'quota' };
      // Canonical primary keys stay the ownership authority; a damaged index
      // field must not leave one project's sidecar behind or take another's.
      const contextRows = continuity.filter(value => isExactDataRecord(value) && typeof value.id === 'string'
        && creativeContinuityProjectIdV1(value.id) === request.projectId);
      const companionRows = values.filter(value => isExactDataRecord(value) && typeof value.id === 'string'
        && creativeCompanionProjectIdV1(value.id) === request.projectId);
      const fence = { id: key(request.projectId, CREATIVE_CONTINUITY_PROJECT_LIFECYCLE_ID_V1), kind: 'context-lifecycle',
        projectId: request.projectId, epoch: crypto.randomUUID(), revision: projectRevision };
      const after = [...continuity.filter(value => !contextRows.includes(value)), fence];
      const remaining = values.filter(value => !companionRows.includes(value));
      if (!parseContext(after, request.projectId)) return { code: 'refused', reason: 'corrupt-store' };
      const afterExamples = inspectCreativeExampleStorageV1(request.projectId, projects, remaining, after);
      if (afterExamples.code !== 'ready') {
        return { code: 'refused', reason: beforeExamples.code !== 'ready'
          ? (beforeExamples.reason === 'project-missing' ? 'project-missing' : 'corrupt-store')
          : 'quota' };
      }
      const forgetScope = countProjectForgetScope(request.projectId, methods, collections?.rows);
      const removed: ProjectContextForgetCountsV1 = { records: parsed.records.length,
        unreadableRecords: parsed.unreadable.length,
        previews: companionRows.filter(value => isExactDataRecord(value) && value.kind === 'example').length,
        events: companionRows.filter(value => isExactDataRecord(value) && value.kind === 'event').length,
        looks: forgetScope.looks, deletedLooks: forgetScope.deletedLooks, photoSets: forgetScope.photoSets };
      for (const value of contextRows) if (isExactDataRecord(value) && typeof value.id === 'string') store.delete(value.id);
      for (const value of companionRows) if (isExactDataRecord(value) && typeof value.id === 'string') exampleStore.delete(value.id);
      store.put(fence);
      for (const value of methods) if (isExactDataRecord(value) && typeof value.id === 'string' && imageMethodProjectId(value.id) === request.projectId) methodStore.delete(value.id);
      methodStore.put({ id: JSON.stringify(['image-method-fence', request.projectId]), epoch: crypto.randomUUID() });
      const remainingCollections = collections ? deleteProjectImageCollectionRows(collections.rows, collections.stores, request.projectId) : undefined;
      deleteProjectImageSetRows(quotaRows, quotaStore, request.projectId, remainingCollections);
      return { code: 'forgotten', projectRevision, fence: { epoch: fence.epoch, revision: fence.revision }, removed };
    }, true);
    if (result.code === 'forgotten') announceProjectContextChangedV1(request.projectId);
    return result;
  } catch { return { code: 'refused', reason: 'storage-unavailable' }; }
}

export interface ProjectContextSelectionV1 {
  readonly projectId: string; readonly expectedProjectRevision: number;
  readonly records: readonly Readonly<{ id: string; revision: number }>[];
  readonly briefRevision: number | null;
}
declare const ticketBrand: unique symbol;
/** Process-local identity only; JSON, manifest digests and reconstructed objects are not tickets. */
export interface ProjectContextTicketV1 { readonly [ticketBrand]: true }
export type ProjectContextReadV1 =
  | Readonly<{ status: 'current'; manifest: ProjectContextManifestV1; ticket: ProjectContextTicketV1 }>
  | Readonly<{ status: 'stale' | 'unavailable' | 'revocation-uncertain'; reason: ProjectContextRefusalV1 }>;
interface ContextCapture {
  fingerprint: string; epochs: string; parsed: ParsedContext; examples: ReadyExamples; brief: LibraryProjectBriefV1 | null;
}
interface ContextTicketState { selection: ProjectContextSelectionV1; capture: ContextCapture; manifest: ProjectContextManifestV1 }
const tickets = new WeakMap<ProjectContextTicketV1, ContextTicketState>();

function captureContext(selection: ProjectContextSelectionV1, projects: readonly LibraryProject[],
  values: readonly unknown[], continuity: readonly unknown[]): ContextCapture | null {
  const project = projects.find(project => project.id === selection.projectId);
  const parsed = parseContext(continuity, selection.projectId);
  const examples = inspectCreativeExampleStorageV1(selection.projectId, projects, values, continuity);
  if (!project || !parsed || parsed.paused || examples.code !== 'ready' || parsed.revision !== selection.expectedProjectRevision) return null;
  if (selection.briefRevision !== null && (!project.brief || project.brief.updatedAt !== selection.briefRevision)) return null;
  for (const selected of selection.records) {
    const row = parsed.records.find(row => row.recordId === selected.id && row.revision === selected.revision);
    if (!row || parsed.revoked.has(row.recordId)) return null;
    const status = disposition(row.payload, examples);
    if (status === 'missing-reference' || status === 'revoked') return null;
  }
  const localContext = continuity.filter(value => isExactDataRecord(value) && (value.id === 'lifecycle'
    || typeof value.id === 'string' && creativeContinuityProjectIdV1(value.id) === selection.projectId));
  const legacyLifecycle = values.find(value => isExactDataRecord(value) && value.id === 'lifecycle');
  const contextLifecycle = continuity.find(value => isExactDataRecord(value) && value.id === 'lifecycle');
  const epochs = canonicalStableJson({ legacy: isExactDataRecord(legacyLifecycle) ? legacyLifecycle.epoch : null,
    context: isExactDataRecord(contextLifecycle) ? contextLifecycle.epoch : null,
    // One project's Forget is visible here and nowhere else; the global epochs
    // deliberately stay put so unrelated projects keep their live tickets.
    project: creativeContinuityProjectEpochV1(continuity, selection.projectId) }, canonicalBudget);
  const brief = selection.briefRevision === null ? null : project.brief ?? null;
  return { parsed, examples, brief, epochs,
    fingerprint: canonicalStableJson({ projectId: selection.projectId, brief, epochs, localContext,
      examples: projectScopedExamples(examples) }, canonicalBudget) };
}

/** Explicit inclusion snapshot, never an execution or provider-sharing grant. */
export async function readProjectContextV1(input: ProjectContextSelectionV1): Promise<ProjectContextReadV1> {
  if (!validId(input.projectId) || !positive(input.expectedProjectRevision) || !Array.isArray(input.records)
    || input.records.length > 24 || input.records.some(record => !validId(record.id) || record.id === 'state' || !positive(record.revision))
    || new Set(input.records.map(record => record.id)).size !== input.records.length
    || !(input.briefRevision === null || Number.isSafeInteger(input.briefRevision) && input.briefRevision >= 0)) {
    return { status: 'unavailable', reason: 'invalid' };
  }
  const selection = Object.freeze({ ...input, records: Object.freeze(input.records.map(record => Object.freeze({ ...record }))) });
  try {
    const checked = await loadCreativeExamplesV1(selection.projectId);
    if (checked.code !== 'ready') return { status: 'unavailable', reason: 'reference-unavailable' };
    const capture = await runCreativeExampleTransactionV1('readonly', (projects, values, _store, continuity) =>
      captureContext(selection, projects, values, continuity));
    if (!capture || !same(projectScopedExamples(capture.examples), projectScopedExamples(checked))) return { status: 'stale', reason: 'stale' };
    const dependencies: ContextDependencyV1[] = [];
    for (const selected of selection.records) {
      const row = capture.parsed.records.find(row => row.recordId === selected.id);
      if (!row) return { status: 'stale', reason: 'stale' };
      const digest = await digestProjectContextPayloadV1(row.payload);
      if (!digest) return { status: 'unavailable', reason: 'invalid' };
      dependencies.push({ kind: row.payload.kind, id: row.recordId, revision: row.revision, digest });
    }
    if (capture.brief) dependencies.push({ kind: 'project-brief', id: selection.projectId, revision: capture.brief.updatedAt,
      digest: await sha256Text(canonicalStableJson(capture.brief, canonicalBudget), { domain: 'project-context-brief-v1' }) });
    dependencies.sort((left, right) => left.kind.localeCompare(right.kind) || left.id.localeCompare(right.id));
    const candidate: ProjectContextManifestV1 = { version: 'project-context-manifest-v1', projectId: selection.projectId,
      projectRevision: capture.parsed.revision, lifecycleDigest: await sha256Text(capture.epochs, { domain: 'project-context-lifecycle-v1' }),
      dependencies: Object.freeze(dependencies.map(value => Object.freeze(value))), manifestDigest: '0'.repeat(64) };
    const manifestDigest = await digestProjectContextManifestV1(candidate);
    if (!manifestDigest) return { status: 'unavailable', reason: 'invalid' };
    const manifest = Object.freeze({ ...candidate, manifestDigest });
    return await runCreativeExampleTransactionV1('readonly', (projects, values, _store, continuity) => {
      const current = captureContext(selection, projects, values, continuity);
      if (!current || current.fingerprint !== capture.fingerprint) return { status: 'stale', reason: 'stale' };
      const ticket = Object.freeze({}) as ProjectContextTicketV1;
      tickets.set(ticket, { selection, capture, manifest });
      return { status: 'current', manifest, ticket };
    });
  } catch { return { status: 'revocation-uncertain', reason: 'storage-unavailable' }; }
}

export type ProjectContextActionResultV1<T> =
  | Readonly<{ status: 'action-ran'; value: T; storage: 'completed' | 'failed-after-action' }>
  | Readonly<{ status: 'stale' | 'unavailable' | 'revocation-uncertain'; reason: ProjectContextRefusalV1 }>
  | Readonly<{ status: 'action-result-unavailable'; reason: 'threw' | 'async-action' }>;

/** Host composition only: invoke a checked synchronous native tail while context writers are excluded. */
export async function withCurrentProjectContextV1<T>(ticket: ProjectContextTicketV1, expectedManifestDigest: string,
  action: () => T & (T extends PromiseLike<unknown> ? never : unknown)): Promise<ProjectContextActionResultV1<T>> {
  const state = tickets.get(ticket);
  if (!state || state.manifest.manifestDigest !== expectedManifestDigest || action.constructor.name === 'AsyncFunction') return { status: 'unavailable', reason: 'invalid' };
  let started = false;
  let invalidAsync = false;
  let ran = false;
  let value: T;
  try {
    return await runCreativeExampleTransactionV1('readonly', (projects, values, _store, continuity) => {
      const current = captureContext(state.selection, projects, values, continuity);
      if (!current || current.fingerprint !== state.capture.fingerprint) return { status: 'stale', reason: 'stale' };
      started = true;
      value = action();
      if (value !== null && (typeof value === 'object' || typeof value === 'function') && 'then' in value) {
        invalidAsync = true;
        throw new Error('A project-context commit tail must be synchronous.');
      }
      ran = true;
      return { status: 'action-ran', value, storage: 'completed' };
    });
  } catch {
    // A later IDB abort does not undo native pixels/history already settled by the action.
    return ran ? { status: 'action-ran', value: value!, storage: 'failed-after-action' }
      : started ? { status: 'action-result-unavailable', reason: invalidAsync ? 'async-action' : 'threw' }
        : { status: 'revocation-uncertain', reason: 'storage-unavailable' };
  }
}


export type ProjectContextMaterialReadV1 =
  | Readonly<{ status: 'current'; material: ProjectContextMaterialV1 }>
  | Readonly<{ status: 'stale' | 'unavailable' | 'revocation-uncertain'; reason: ProjectContextRefusalV1 }>;

/** Resolve explicitly included metadata from checked private storage evidence; this is never a grant. */
export async function resolveProjectContextMaterialV1(ticket: ProjectContextTicketV1,
  expectedManifestDigest: string): Promise<ProjectContextMaterialReadV1> {
  const state = tickets.get(ticket);
  if (!state || state.manifest.manifestDigest !== expectedManifestDigest) return { status: 'unavailable', reason: 'invalid' };
  const entries: ProjectContextMaterialV1['entries'][number][] = [];
  let standingBrief: ProjectContextMaterialV1['standingBrief'] = null;
  for (const dependency of state.manifest.dependencies) {
    if (dependency.kind === 'project-brief') {
      if (!state.capture.brief) return { status: 'unavailable', reason: 'invalid' };
      standingBrief = { dependency, brief: state.capture.brief };
      continue;
    }
    const record = state.capture.parsed.records.find(row => row.recordId === dependency.id && row.revision === dependency.revision);
    if (!record) return { status: 'unavailable', reason: 'invalid' };
    const payload = record.payload;
    let temperaturePermille: number | null = null;
    if (payload.kind === 'direction' || 'origin' in payload && payload.origin === 'compared') {
      const reference = state.capture.examples.examples.find(row => row.example.id === payload.reference.exampleId
        && row.example.previewDigest === payload.reference.previewDigest);
      const treatment = reference?.example.treatment;
      if (treatment?.templateId === 'temperature-v1' || treatment?.templateId === 'exposure-temperature-v1') temperaturePermille = treatment.temperaturePermille;
    }
    entries.push({ dependency, payload, temperaturePermille });
  }
  // The parser copies the private capture before any material is exposed to host callers.
  const material = parseProjectContextMaterialV1({ version: 'project-context-material-v1', manifestDigest: expectedManifestDigest,
    standingBrief, entries }, state.manifest);
  if (!material) return { status: 'unavailable', reason: 'invalid' };
  const checked = await withCurrentProjectContextV1(ticket, expectedManifestDigest, () => material);
  if (checked.status === 'action-ran') return checked.storage === 'completed' ? { status: 'current', material: checked.value }
    : { status: 'revocation-uncertain', reason: 'storage-unavailable' };
  if (checked.status === 'action-result-unavailable') return { status: 'revocation-uncertain', reason: 'storage-unavailable' };
  return checked;
}


/** Library transaction seam only. A boolean projection is not a publication witness. */
export function projectContextTicketMatchesStorageV1(ticket: ProjectContextTicketV1, projectId: string, expectedManifestDigest: string,
  projects: readonly LibraryProject[], examples: readonly unknown[], continuity: readonly unknown[]): boolean {
  const state = tickets.get(ticket);
  if (!state || state.selection.projectId !== projectId || state.manifest.manifestDigest !== expectedManifestDigest) return false;
  try { return captureContext(state.selection, projects, examples, continuity)?.fingerprint === state.capture.fingerprint; }
  catch { return false; }
}

/** Final Keep only: archive and install atomically with all three context stores in the write transaction. */
export async function pushProjectDocumentVersionWithCurrentContextV1(
  projectId: string, refId: string, next: Parameters<typeof pushProjectDocumentVersionIfCapacityV1>[2],
  versionId: string, savedAt: number, options: Readonly<{
    expectedHeadTileDocumentId: string; expectedHeadRevisionAtAdd: number | null; expectedVersionCount: number;
    expectedExampleHead?: Readonly<{ documentRefId: string; headTileDocumentId: string; revisionAtAdd: number | null; versionCount: number }>;
    expectedProjectUpdatedAt: number; expectedProjectIncarnation: string; contextTicket: ProjectContextTicketV1; expectedContextManifestDigest: string;
    assertMaySave: () => boolean;
  }>,
): ReturnType<typeof pushProjectDocumentVersionIfCapacityV1> {
  return pushProjectDocumentVersionIfCapacityV1(projectId, refId, next, versionId, savedAt, {
    mode: 'archive-head', expectedHeadTileDocumentId: options.expectedHeadTileDocumentId,
    expectedHeadRevisionAtAdd: options.expectedHeadRevisionAtAdd, expectedVersionCount: options.expectedVersionCount,
    expectedExampleHead: options.expectedExampleHead,
    expectedProjectUpdatedAt: options.expectedProjectUpdatedAt, assertMaySave: options.assertMaySave,
    projectContext: { ticket: options.contextTicket, incarnation: options.expectedProjectIncarnation, manifestDigest: options.expectedContextManifestDigest },
  });
}


/** Save Direction commits its validated preview/example and named record together, or neither. */
export async function saveProjectDirectionWithExampleV1(input: SaveProjectContextRecordV1,
  exampleInput: CreativeProjectExampleV1, preview: Blob): Promise<ProjectContextWriteResultV1> {
  const payload = parseProjectContextPayloadV1(input.payload);
  const example = parseCreativeProjectExampleV1(exampleInput);
  if (!validId(input.projectId) || !validId(input.id) || creativeContinuityReservedRecordIdV1(input.id) || !payload || payload.kind !== 'direction'
    || !example || example.projectId !== input.projectId || example.assignmentId !== input.assignmentId
    || payload.reference.exampleId !== example.id || payload.reference.previewDigest !== example.previewDigest
    || !positive(input.expectedProjectRevision) || !(input.expectedRevision === null || positive(input.expectedRevision))) return refused('invalid');
  const request = { ...input, payload };
  try {
    const prepared = await prepareCreativeExampleSaveV1(example, preview);
    if (prepared.code !== 'ready') return refused(prepared.reason === 'quota' ? 'quota' : 'reference-unavailable');
    const result = await runCreativeExampleTransactionV1<ProjectContextWriteResultV1>('readwrite', (projects, values, exampleStore, continuity, store) => {
      if (!projects.some(project => project.id === request.projectId)) return refused('project-missing');
      const parsed = parseContext(continuity, request.projectId);
      if (!parsed) return refused('corrupt-store');
      if (parsed.revision !== request.expectedProjectRevision) return refused('stale');
      if (parsed.paused) return refused('context-paused');
      if (parsed.revoked.has(request.id)) return refused('record-revoked');
      if (parsed.unreadable.some(row => row.recordId === request.id)) return refused('corrupt-store');
      const before = parsed.records.find(row => row.recordId === request.id);
      if ((before?.revision ?? null) !== request.expectedRevision) return refused('stale');
      if (!before && parsed.records.length + parsed.unreadable.length >= 24) return refused('quota');
      const unchanged = before && same(before.payload, payload) && before.assignmentId === request.assignmentId;
      const revision = unchanged ? before.revision : (before?.revision ?? 0) + 1;
      const projectRevision = unchanged ? parsed.revision : parsed.revision + 1;
      if (!positive(revision) || !positive(projectRevision)) return refused('quota');
      const now = Date.now();
      const row: StoredContext = { id: key(request.projectId, request.id), kind: 'context-record', recordId: request.id,
        projectId: request.projectId, assignmentId: request.assignmentId, exampleId: example.id,
        revision, createdAt: before?.createdAt ?? now, updatedAt: Math.max(now, before?.updatedAt ?? now), payload };
      const state = { id: key(request.projectId, 'state'), kind: 'context-state', projectId: request.projectId, revision: projectRevision };
      const after = unchanged ? [...continuity]
        : [...continuity.filter(value => isExactDataRecord(value) && value.id !== row.id && value.id !== state.id), row, state];
      // Ownership is claimed only for a preview this save creates. Naming an
      // already saved example never takes ownership of someone else's bytes.
      const existingExample = values.some(value => isExactDataRecord(value) && value.id === exampleKey(request.projectId, example.id));
      const claim = existingExample || parsed.shared.has(example.id)
        || parsed.claims.some(candidate => candidate.exampleId === example.id) ? null
        : { id: claimKey(request.projectId, example.id), kind: 'context-owned-preview', projectId: request.projectId,
          assignmentId: request.assignmentId, recordId: request.id, exampleId: example.id, exampleRevision: 1,
          previewDigest: example.previewDigest };
      if (claim) after.push(claim);
      const lifecycle = continuity.find(value => isExactDataRecord(value) && value.id === 'lifecycle')
        ?? { id: 'lifecycle', epoch: crypto.randomUUID() };
      if (!continuity.includes(lifecycle)) after.push(lifecycle);
      if (!parseContext(after, request.projectId)) return refused('quota');
      const saved = commitPreparedCreativeExampleSaveV1(prepared.ticket, projects, values, exampleStore, after, store);
      if (saved.code === 'refused') return refused(saved.reason === 'quota' ? 'quota' : saved.reason === 'stale' ? 'stale' : 'reference-unavailable');
      if (!unchanged) { store.put(row); store.put(state); }
      if (claim) store.put(claim);
      if (!continuity.includes(lifecycle)) store.put(lifecycle);
      return { code: unchanged && saved.code === 'unchanged' ? 'unchanged' : 'saved', revision, projectRevision };
    });
    if (result.code === 'saved') announceProjectContextChangedV1(request.projectId);
    return result;
  } catch { return refused('storage-unavailable'); }
}
