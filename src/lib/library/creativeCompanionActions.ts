/**
 * First-use compatibility accounting and destructive cleanup for the optional
 * creative companion stores. The database owner injects its canonical key
 * parser, byte counter, and transaction entry so this module never opens or
 * holds an IndexedDB transaction across an unrelated await.
 */

import { isRecord } from '@/lib/guards';
import { eraseSharedImageQuotaRows } from './sharedImageQuota';
import { eraseImageCollectionRows, type ImageCollectionRows, type ImageCollectionStores } from './imageCollectionSchema';

import type { LibraryProject } from './types';

/**
 * Reserved continuity record ids stay inside the existing
 * `['context', projectId, <recordId>]` key grammar so a rolled-back
 * compatibility opener still resolves their owner, accounts for their bytes,
 * and deletes them. Compatibility never interprets their fields.
 */
export const CREATIVE_CONTINUITY_PROJECT_LIFECYCLE_ID_V1 = 'lifecycle';
export const CREATIVE_CONTINUITY_OWNED_PREVIEW_PREFIX_V1 = 'owned-preview:';
export const CREATIVE_CONTINUITY_STATE_ID_V1 = 'state';

/** Ids a person's saved record may never claim. */
export function creativeContinuityReservedRecordIdV1(recordId: string): boolean {
  return recordId === CREATIVE_CONTINUITY_STATE_ID_V1 || recordId === CREATIVE_CONTINUITY_PROJECT_LIFECYCLE_ID_V1
    || recordId.startsWith(CREATIVE_CONTINUITY_OWNED_PREVIEW_PREFIX_V1);
}

export function creativeContinuityKeyV1(projectId: string, recordId: string): string {
  return JSON.stringify(['context', projectId, recordId]);
}

/**
 * Per-project content-free lifecycle epoch. `null` means the project has never
 * been forgotten. Envelope reading only: no CP payload is parsed or activated.
 */
export function creativeContinuityProjectEpochV1(values: readonly unknown[], projectId: string): string | null {
  const id = creativeContinuityKeyV1(projectId, CREATIVE_CONTINUITY_PROJECT_LIFECYCLE_ID_V1);
  const row = values.find((value) => isRecord(value) && value.id === id);
  return isRecord(row) && typeof row.epoch === 'string' ? row.epoch : null;
}

export interface CreativeCompanionAccountingPortsV1 {
  readonly continuityProjectId: (key: IDBValidKey) => string | null;
  readonly jsonBytes: (value: unknown) => number;
}

export interface CreativeCompanionAccountingV1 {
  readonly creativeContinuityMetadataUsageV1: (
    values: readonly unknown[],
    projectId?: string,
  ) => { totalBytes: number; projectBytes: number };
  readonly creativeMemoryReservationBytesV1: (
    values: readonly unknown[],
    projectId?: string,
  ) => { totalBytes: number; projectBytes: number };
}

/** Fixed fallback capacity; a UUID epoch plus one global stop bit, no project IDs. */
export const CREATIVE_MEMORY_LIFECYCLE_RESERVE_BYTES_V1 = new TextEncoder().encode(JSON.stringify({
  id: 'lifecycle', kind: 'lifecycle', epoch: 'x'.repeat(36), memoryClosed: true,
})).length;

/** Budget only owned creative projects; unrelated Library membership costs zero. */
export function creativeMemoryReservationBytesV1(
  values: readonly unknown[],
  projectId?: string,
): { totalBytes: number; projectBytes: number } {
  const lifecycle = values.find((value) => isRecord(value) && value.kind === 'lifecycle');
  const globalClosed = isRecord(lifecycle) && lifecycle.memoryClosed === true;
  const lifecycleBytes = lifecycle ? new TextEncoder().encode(JSON.stringify(lifecycle)).length : 0;
  let totalBytes = Math.max(0, CREATIVE_MEMORY_LIFECYCLE_RESERVE_BYTES_V1 - lifecycleBytes);
  let projectBytes = 0;
  if (!globalClosed) {
    const projects = new Set<string>();
    const closed = new Set<string>();
    for (const value of values) {
      if (!isRecord(value) || typeof value.projectId !== 'string') continue;
      if (value.kind === 'memory-closed') closed.add(value.projectId);
      if (value.kind === 'example' || value.kind === 'event' || value.kind === 'settlement-revoked') projects.add(value.projectId);
    }
    for (const id of projects) {
      if (closed.has(id)) continue;
      const bytes = new TextEncoder().encode(JSON.stringify({ id: JSON.stringify(['memory-closed', id]), kind: 'memory-closed', projectId: id })).length;
      totalBytes += bytes;
      if (id === projectId) projectBytes = bytes;
    }
  }
  return { totalBytes, projectBytes };
}

export function createCreativeCompanionAccountingV1(
  ports: CreativeCompanionAccountingPortsV1,
): CreativeCompanionAccountingV1 {
  /** Compatibility accounting only: this must never parse/activate CP payloads. */
  const creativeContinuityMetadataUsageV1 = (
    values: readonly unknown[],
    projectId?: string,
  ): { totalBytes: number; projectBytes: number } => {
    if (values.length === 0) return { totalBytes: 0, projectBytes: 0 };
    let totalBytes = 0;
    let projectBytes = 0;
    let lifecycleBytes = 0;
    let globalClosed = false;
    const projects = new Set<string>();
    const closed = new Set<string>();
    for (const value of values) {
      if (!isRecord(value) || typeof value.id !== 'string') return { totalBytes: Infinity, projectBytes: Infinity };
      const bytes = ports.jsonBytes(value);
      totalBytes += bytes;
      if (value.id === 'lifecycle') {
        if (typeof value.epoch !== 'string' || !/^[a-f0-9-]{36}$/.test(value.epoch)
          || Object.keys(value).some((key) => !['id', 'epoch', 'contextClosed'].includes(key))
          || !(value.contextClosed === undefined || value.contextClosed === true)) return { totalBytes: Infinity, projectBytes: Infinity };
        lifecycleBytes = bytes;
        globalClosed = value.contextClosed === true;
        continue;
      }
      const owner = ports.continuityProjectId(value.id);
      if (owner === null || owner !== value.projectId) return { totalBytes: Infinity, projectBytes: Infinity };
      projects.add(owner);
      if (value.id === JSON.stringify(['context-closed', owner])) closed.add(owner);
      if (owner === projectId) projectBytes += bytes;
    }
    const globalReserve = ports.jsonBytes({ id: 'lifecycle', epoch: '0'.repeat(36), contextClosed: true });
    totalBytes += Math.max(0, globalReserve - lifecycleBytes);
    if (!globalClosed) for (const owner of projects) {
      if (closed.has(owner)) continue;
      const reserve = ports.jsonBytes({ id: JSON.stringify(['context-closed', owner]), projectId: owner });
      totalBytes += reserve;
      if (owner === projectId) projectBytes += reserve;
    }
    return { totalBytes, projectBytes };
  };

  return { creativeContinuityMetadataUsageV1, creativeMemoryReservationBytesV1 };
}

export interface CreativeCompanionTransactionV1 {
  <T>(
    mode: IDBTransactionMode,
    work: (
      projects: readonly LibraryProject[],
      records: readonly unknown[],
      store: IDBObjectStore,
      continuityRecords: readonly unknown[],
      continuityStore: IDBObjectStore,
      methodRecords: readonly unknown[],
      methodStore: IDBObjectStore,
      quotaRecords: readonly unknown[],
      quotaStore: IDBObjectStore,
      collections?: Readonly<{ rows: ImageCollectionRows; stores: ImageCollectionStores }>,
    ) => T,
  ): Promise<T>;
}

export interface CreativeCompanionActionPortsV1 extends CreativeCompanionAccountingPortsV1 {
  readonly isPhotoJournalKey: (key: IDBValidKey) => boolean;
  readonly transact: CreativeCompanionTransactionV1;
}

export interface CreativeCompanionActionsV1 {
  readonly deleteCreativeAssignmentDataV1: (assignmentId: string) => Promise<void>;
  readonly clearCreativeAssignmentDataV1: () => Promise<void>;
  readonly clearCreativeExampleDataV1: () => Promise<void>;
}

export function createCreativeCompanionActions(
  ports: CreativeCompanionActionPortsV1,
): CreativeCompanionActionsV1 {
  const accounting = createCreativeCompanionAccountingV1(ports);
  const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);

  /**
   * Reads ownership envelopes only. Retained examples must still pass the
   * on-demand adapter's full validation before use.
   */
  const cleanupCreativeAssignments = async (assignmentId: string | null): Promise<void> => {
    if (assignmentId !== null && !validId(assignmentId)) throw new Error('Invalid Assignment identity.');
    await ports.transact('readwrite', (projects, values, store, continuity, continuityStore) => {
      const contextRemoved = continuity.filter((value) => isRecord(value) && value.id !== 'lifecycle'
        && typeof value.id === 'string' && (assignmentId === null ? value.assignmentId !== null && value.assignmentId !== undefined : value.assignmentId === assignmentId));
      const contextNext = continuity.filter((value) => !contextRemoved.includes(value));
      const retiredIds = new Set<string>(assignmentId === null ? [] : [assignmentId]);
      const next: unknown[] = [];
      const writes: Record<string, unknown>[] = [];
      const deletions: string[] = [];
      for (const value of values) {
        if (!isRecord(value)) { next.push(value); continue; }
        const owned = assignmentId === null || value.assignmentId === assignmentId;
        if (!owned || value.kind === 'lifecycle' || value.kind === 'assignment-deleted' || value.kind === 'memory-closed') { next.push(value); continue; }
        if (validId(value.assignmentId)) retiredIds.add(value.assignmentId);
        if ((value.kind === 'event' || value.kind === 'settlement-revoked') && typeof value.id === 'string') {
          deletions.push(value.id); continue;
        }
        if (value.kind === 'example' && value.assignmentId === null) { next.push(value); continue; }
        if (value.kind === 'example' && typeof value.id === 'string' && isRecord(value.example)
          && validId(value.assignmentId) && value.example.assignmentId === value.assignmentId
          && value.example.projectId === value.projectId && validId(value.projectId)
          && value.id === JSON.stringify(['example', value.projectId, value.example.id])
          && projects.some((project) => project.id === value.projectId)
          && typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision > 0) {
          const detached = { ...value, assignmentId: null, example: { ...value.example, assignmentId: null }, revision: value.revision + 1 };
          next.push(detached); writes.push(detached);
        } else if (typeof value.id === 'string') { deletions.push(value.id); }
        else { next.push(value); }
      }
      for (const id of retiredIds) {
        const tombstone = { id: JSON.stringify(['assignment-deleted', id]), kind: 'assignment-deleted', assignmentId: id };
        if (!next.some((value) => isRecord(value) && value.id === tombstone.id)) next.push(tombstone);
        writes.push(tombstone);
      }
      const priorLifecycle = values.find((value) => isRecord(value) && value.kind === 'lifecycle');
      const lifecycle = { id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID(),
        ...(isRecord(priorLifecycle) && priorLifecycle.memoryClosed === true ? { memoryClosed: true } : {}) };
      const final = [...next.filter((value) => !(isRecord(value) && value.kind === 'lifecycle')), lifecycle];
      let bytes = final.reduce<number>((sum, value) => sum + new TextEncoder().encode(JSON.stringify(
        isRecord(value) && value.kind === 'example' ? { ...value, blob: undefined } : value,
      )).length, 0);
      bytes += accounting.creativeMemoryReservationBytesV1(final).totalBytes
        + accounting.creativeContinuityMetadataUsageV1(contextNext).totalBytes;
      if (bytes > 1024 * 1024) throw new Error('Creative cleanup metadata capacity exceeded.');
      for (const row of contextRemoved) if (isRecord(row) && typeof row.id === 'string') continuityStore.delete(row.id);
      for (const id of deletions) store.delete(id);
      for (const row of writes) store.put(row);
      store.put(lifecycle);
    });
  };

  return {
    deleteCreativeAssignmentDataV1: assignmentId => cleanupCreativeAssignments(assignmentId),
    clearCreativeAssignmentDataV1: () => cleanupCreativeAssignments(null),
    clearCreativeExampleDataV1: () => ports.transact('readwrite', (_projects, _values, store, _continuity, continuityStore, methods, methodStore, _quotaRows, quotaStore, collections) => {
      if (collections) eraseImageCollectionRows(collections.stores);
      eraseSharedImageQuotaRows(quotaStore);
      store.clear();
      continuityStore.clear();
      // A photo's committed Undo stays readable after its Look is erased.
      for (const row of methods) {
        if (isRecord(row) && !ports.isPhotoJournalKey(row.id as IDBValidKey)) methodStore.delete(row.id as IDBValidKey);
      }
      // Both content-free epochs fence work captured before Erase. Saved
      // Library projects and their human-authored briefs survive.
      store.put({ id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID() });
      continuityStore.put({ id: 'lifecycle', epoch: crypto.randomUUID() });
    }),
  };
}
