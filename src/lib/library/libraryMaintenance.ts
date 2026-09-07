/** Deferred local maintenance. The Library opener owns and injects every storage capability. */
import { isRecord } from '@/lib/guards';
import type { LibraryProject } from './types';
import type { TileDeletionClaim, TileIntegrityReconcileReport } from './libraryDb';
import type { SeriesDraftCleanupV1 as SeriesCleanup } from '@/lib/automation/agent/creativePartner/series/seriesPersistence';
import { TILE_DELETE_LEASE_MS, TILE_REPAIR_ORPHAN_GRACE_MS, collectProjectTileIds, collectProjectsTileIds,
  createTileMaintenanceRecord, tileMaintenanceId, tileRetryDelayMs, type TileMaintenanceRecord, type TileMaintenanceReason } from './tileIntegrity';

interface MaintenanceRows {
  values: readonly unknown[];
  projects: LibraryProject[];
  maintenance: Map<string, TileMaintenanceRecord>;
  corruptMaintenanceCount: number;
}
interface MaintenancePort {
  transact<T>(action: (rows: MaintenanceRows, store: IDBObjectStore) => T, deleteCreativeProjectId?: string): Promise<T>;
  readRows(): Promise<unknown[]>;
  deleteCleanupMarker(operationId: string): Promise<void>;
  projectIncarnation(rows: MaintenanceRows, id: string): string | null;
  readProjectIncarnation(id: string): Promise<string | null>;
  projectIncarnationKey(id: string): IDBValidKey;
  seriesCleanupKey(operationId: string): IDBValidKey;
  jsonBytes(value: unknown): number;
  journalDroppedTiles(store: IDBObjectStore, rows: MaintenanceRows, dropped: ReadonlySet<string>, referencedAfter: ReadonlySet<string>, reason: TileMaintenanceReason, now: number): void;
  pendingError(project: LibraryProject, operationId: string, cause: unknown): Error;
}

/** Module-private composition: importing maintenance alone confers no database access. */
export function createLibraryMaintenance(port: MaintenancePort) {
  async function inspectPendingSeriesCleanup(markers: readonly unknown[]): Promise<readonly { operationId: string; projectId: string | null }[]> {
    const { parseSeriesDraftCleanupV1 } = await import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
    return markers.flatMap(value => {
      if (!isRecord(value) || !Array.isArray(value.id) || value.id.length !== 2 || value.id[0] !== 'series-cleanup-v1') return [];
      const capture = parseSeriesDraftCleanupV1(value.capture);
      return [{ operationId: String(value.id[1]), projectId: capture && value.id[1] === capture.operationId ? capture.projectId : null }];
    });
  }

  /**
   * Journals and leases an explicit project's newly unreferenced tiles in the
   * same transaction as metadata deletion. No maintenance worker can win a gap
   * between the durable delete and the eager drain.
   */
  function claimDroppedProjectTiles(
    store: IDBObjectStore,
    rows: MaintenanceRows,
    dropped: ReadonlySet<string>,
    referencedAfter: ReadonlySet<string>,
    leaseOwner: string,
    now: number,
  ): TileDeletionClaim[] {
    const claims: TileDeletionClaim[] = [];
    for (const tileDocumentId of dropped) {
      if (referencedAfter.has(tileDocumentId)) {
        store.delete(tileMaintenanceId(tileDocumentId));
        continue;
      }
      const existing = rows.maintenance.get(tileDocumentId);
      if (existing?.phase === 'deleting' && (existing.expiresAt ?? 0) > now) {
        continue;
      }
      const candidate = existing ?? createTileMaintenanceRecord(
        tileDocumentId,
        'candidate',
        'project-delete',
        now,
        now,
      );
      const expiresAt = now + TILE_DELETE_LEASE_MS;
      const deleting: TileMaintenanceRecord = {
        ...candidate,
        phase: 'deleting',
        reason: 'project-delete',
        updatedAt: now,
        notBefore: now,
        fence: candidate.fence + 1,
        leaseOwner,
        expiresAt,
      };
      store.put(deleting);
      claims.push({
        tileDocumentId,
        fence: deleting.fence,
        leaseOwner,
        expiresAt,
        reason: deleting.reason,
        attemptCount: deleting.attemptCount,
      });
    }
    return claims;
  }

  async function completeProjectSeriesCleanup(capture: SeriesCleanup): Promise<void> {
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    const outcome = await automationJobsDatabase.deleteCapturedSeriesDraftsV1(capture);
    if (outcome.status !== 'completed') throw new Error('The captured series cleanup fence is unavailable.');
    await port.deleteCleanupMarker(capture.operationId);
  }

  /** Replay immutable captures only; a same-ID replacement is never a retry target. */
  async function retryPendingProjectSeriesCleanupV1(operationIds?: readonly string[]): Promise<{
    completed: number; pending: number; failures: readonly { operationId: string; cause: unknown }[];
  }> {
    const { parseSeriesDraftCleanupV1 } = await import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
    const values = await port.readRows();
    let completed = 0;
    const failures: { operationId: string; cause: unknown }[] = [];
    for (const value of values as unknown[]) {
      if (!isRecord(value) || !Array.isArray(value.id) || value.id.length !== 2 || value.id[0] !== 'series-cleanup-v1') continue;
      if (operationIds !== undefined && !operationIds.includes(String(value.id[1]))) continue;
      const capture = parseSeriesDraftCleanupV1(value.capture);
      if (!capture || value.id[1] !== capture.operationId) {
        failures.push({ operationId: String(value.id[1]), cause: new Error('The retained series cleanup record is malformed.') });
        continue;
      }
      try { await completeProjectSeriesCleanup(capture); completed += 1; }
      catch (cause) { failures.push({ operationId: capture.operationId, cause }); }
    }
    return { completed, pending: failures.length, failures };
  }

  function journalProjectSeriesCleanup(rows: MaintenanceRows, store: IDBObjectStore, id: string,
    incarnation: string, capture: SeriesCleanup): void {
    if (port.projectIncarnation(rows, id) !== incarnation) throw new Error('The project changed identity before deletion.');
    const pending = rows.values.filter(value => isRecord(value) && Array.isArray(value.id) && value.id[0] === 'series-cleanup-v1');
    if (pending.length >= 100 || pending.reduce<number>((bytes, value) => bytes + port.jsonBytes(value), 0)
      + port.jsonBytes({ id: port.seriesCleanupKey(capture.operationId), capture }) > 1024 * 1024) {
      throw new Error('Retry pending local series cleanup before deleting another project.');
    }
    store.delete(port.projectIncarnationKey(id));
    store.put({ id: port.seriesCleanupKey(capture.operationId), capture });
  }

  interface ProjectDeletionCommit {
    project: LibraryProject;
    claims: TileDeletionClaim[];
  }

  async function commitProjectDeletionWithClaims(
    id: string,
    leaseOwner: string,
    now: number,
    incarnation: string,
    capture: SeriesCleanup,
  ): Promise<ProjectDeletionCommit | null> {
    return port.transact((rows, store) => {
      const project = rows.projects.find((candidate) => candidate.id === id);
      if (!project) return null;
      const projectsAfter = rows.projects.filter((candidate) => candidate.id !== id);
      const dropped = collectProjectTileIds(project);
      const referencedAfter = collectProjectsTileIds(projectsAfter);
      journalProjectSeriesCleanup(rows, store, id, incarnation, capture);
      store.delete(id);
      const claims = claimDroppedProjectTiles(
        store,
        rows,
        dropped,
        referencedAfter,
        leaseOwner,
        now,
      );
      return { project, claims };
    }, id);
  }

  async function commitProjectDeletionWithJournal(
    id: string,
    now: number,
    incarnation: string,
    capture: SeriesCleanup,
  ): Promise<LibraryProject | null> {
    return port.transact((rows, store) => {
      const project = rows.projects.find((candidate) => candidate.id === id);
      if (!project) return null;
      const projectsAfter = rows.projects.filter((candidate) => candidate.id !== id);
      journalProjectSeriesCleanup(rows, store, id, incarnation, capture);
      store.delete(id);
      port.journalDroppedTiles(
        store,
        rows,
        collectProjectTileIds(project),
        collectProjectsTileIds(projectsAfter),
        'project-delete',
        now,
      );
      return project;
    }, id);
  }

  /** Deletes metadata, journals dropped heads/versions, then eagerly drains their physical tiles. */
  async function deleteProjectWithTileIntegrity(id: string, now = Date.now()): Promise<LibraryProject | null> {
    const incarnation = await port.readProjectIncarnation(id);
    if (incarnation === null) return null;
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    const capture = await automationJobsDatabase.captureSeriesDraftCleanupV1(id, incarnation);
    let project: LibraryProject | null;
    try { project = await deleteProjectWithCapturedCleanup(id, now, incarnation, capture); }
    catch (error) {
      try { await automationJobsDatabase.cancelSeriesDraftCleanupV1(capture); }
      catch (cause) { throw Object.assign(new Error('Project deletion did not commit and its series fence could not be released.'), { deletionCause: error, cleanupCause: cause }); }
      throw error;
    }
    if (!project) { await automationJobsDatabase.cancelSeriesDraftCleanupV1(capture); return null; }
    try { await completeProjectSeriesCleanup(capture); }
    catch (cause) { throw port.pendingError(project, capture.operationId, cause); }
    return project;
  }

  async function deleteProjectWithCapturedCleanup(id: string, now: number, incarnation: string,
    capture: SeriesCleanup): Promise<LibraryProject | null> {

    let queueProjectSnapshotDeletion:
      | typeof import('./projectDocuments').withProjectSnapshotDeletionQueue
      | undefined;
    try {
      const projectDocuments = await import('./projectDocuments');
      queueProjectSnapshotDeletion = projectDocuments.withProjectSnapshotDeletionQueue;
    } catch {
      return commitProjectDeletionWithJournal(id, now, incarnation, capture);
    }
    if (typeof queueProjectSnapshotDeletion !== 'function') {
      return commitProjectDeletionWithJournal(id, now, incarnation, capture);
    }

    let committedProject: LibraryProject | undefined;
    try {
      return await queueProjectSnapshotDeletion(async (deleteSnapshotNow) => {
        const claimNow = Date.now();
        const leaseOwner = `project-delete:${id}:${claimNow}`;
        const deletion = await commitProjectDeletionWithClaims(id, leaseOwner, claimNow, incarnation, capture);
        if (!deletion) return null;
        committedProject = deletion.project;
        await drainProjectTileDeletions(deletion.claims, deleteSnapshotNow);
        return deletion.project;
      });
    } catch (error) {
      if (committedProject) return committedProject;
      throw error;
    }
  }

  async function claimTileDeletion(
    leaseOwner: string,
    now = Date.now(),
  ): Promise<TileDeletionClaim | null> {
    if (!leaseOwner) throw new Error('A tile deletion claim requires a lease owner.');
    return port.transact((rows, store) => {
      const referenced = collectProjectsTileIds(rows.projects);
      const eligible: TileMaintenanceRecord[] = [];
      for (const record of rows.maintenance.values()) {
        if (referenced.has(record.tileDocumentId)) {
          store.delete(record.id);
          continue;
        }
        if (record.phase === 'deleting') {
          if ((record.expiresAt ?? 0) <= now) eligible.push(record);
        } else if (
          record.notBefore <= now
          && (record.phase === 'candidate'
            || (record.phase === 'provisioning' && record.reason === 'snapshot-provision'))
        ) {
          eligible.push(record);
        }
      }
      eligible.sort((a, b) => (a.notBefore - b.notBefore)
        || (a.firstObservedAt - b.firstObservedAt)
        || a.tileDocumentId.localeCompare(b.tileDocumentId));
      const selected = eligible[0];
      if (!selected) return null;
      const deleting: TileMaintenanceRecord = {
        ...selected,
        phase: 'deleting',
        updatedAt: now,
        fence: selected.fence + 1,
        leaseOwner,
        expiresAt: now + TILE_DELETE_LEASE_MS,
      };
      store.put(deleting);
      return {
        tileDocumentId: deleting.tileDocumentId,
        fence: deleting.fence,
        leaseOwner,
        expiresAt: deleting.expiresAt as number,
        reason: deleting.reason,
        attemptCount: deleting.attemptCount,
      };
    });
  }

  async function completeTileDeletion(
    tileDocumentId: string,
    fence: number,
  ): Promise<boolean> {
    return port.transact((rows, store) => {
      const record = rows.maintenance.get(tileDocumentId);
      if (!record || record.phase !== 'deleting' || record.fence !== fence) return false;
      store.delete(record.id);
      return true;
    });
  }

  /** Returns a matching lease to candidate state with capped exponential backoff. */
  async function failTileDeletion(
    tileDocumentId: string,
    fence: number,
    now = Date.now(),
  ): Promise<boolean> {
    return port.transact((rows, store) => {
      const record = rows.maintenance.get(tileDocumentId);
      if (!record || record.phase !== 'deleting' || record.fence !== fence) return false;
      const nextAttempt = record.attemptCount + 1;
      const candidate: TileMaintenanceRecord = {
        ...record,
        phase: 'candidate',
        updatedAt: now,
        attemptCount: nextAttempt,
        notBefore: now + tileRetryDelayMs(record.attemptCount),
      };
      delete candidate.leaseOwner;
      delete candidate.expiresAt;
      store.put(candidate);
      return true;
    });
  }

  async function renewTileDeletionClaims(
    claims: readonly TileDeletionClaim[],
    now = Date.now(),
  ): Promise<TileDeletionClaim[]> {
    if (claims.length === 0) return [];
    return port.transact((rows, store) => {
      const referenced = collectProjectsTileIds(rows.projects);
      const renewed: TileDeletionClaim[] = [];
      for (const claim of claims) {
        const record = rows.maintenance.get(claim.tileDocumentId);
        if (referenced.has(claim.tileDocumentId)) {
          if (record) store.delete(record.id);
          continue;
        }
        if (
          !record
          || record.phase !== 'deleting'
          || record.fence !== claim.fence
          || record.leaseOwner !== claim.leaseOwner
        ) {
          continue;
        }
        const deleting: TileMaintenanceRecord = {
          ...record,
          updatedAt: now,
          expiresAt: now + TILE_DELETE_LEASE_MS,
        };
        store.put(deleting);
        renewed.push({
          ...claim,
          expiresAt: deleting.expiresAt as number,
        });
      }
      return renewed;
    });
  }

  /**
   * Best-effort post-commit drain for an explicit project deletion. The metadata
   * transaction above is already authoritative, so a physical-store or chunk
   * failure must leave retryable maintenance rather than reject a deletion that
   * durably happened. Hydration reconciliation remains the crash-recovery path.
   */
  async function drainProjectTileDeletions(
    claims: readonly TileDeletionClaim[],
    deleteSnapshotNow: (tileDocumentId: string) => Promise<void>,
  ): Promise<void> {
    let pending = [...claims];
    while (pending.length > 0) {
      let renewed: TileDeletionClaim[];
      try {
        renewed = await renewTileDeletionClaims(pending, Date.now());
      } catch {
        return;
      }
      const claim = renewed[0];
      if (!claim) return;
      pending = renewed.slice(1);
      try {
        await deleteSnapshotNow(claim.tileDocumentId);
      } catch {
        try {
          await failTileDeletion(claim.tileDocumentId, claim.fence, Date.now());
        } catch {
          return;
        }
        continue;
      }
      try {
        await completeTileDeletion(claim.tileDocumentId, claim.fence);
      } catch {
        return;
      }
    }
  }

  async function reconcileTileIntegrity(
    physicalTileIds: readonly string[],
    now = Date.now(),
  ): Promise<TileIntegrityReconcileReport> {
    const physical = new Set(physicalTileIds);
    return port.transact((rows, store) => {
      const referenced = collectProjectsTileIds(rows.projects);
      const missingReferencedTileIds = [...referenced].filter((id) => !physical.has(id)).sort();
      const orphanTileIds = [...physical].filter((id) => !referenced.has(id)).sort();

      for (const tileId of referenced) store.delete(tileMaintenanceId(tileId));
      for (const [tileId, record] of rows.maintenance) {
        if (!physical.has(tileId) && !referenced.has(tileId)) store.delete(record.id);
      }
      for (const tileId of orphanTileIds) {
        const existing = rows.maintenance.get(tileId);
        if (!existing) {
          store.put(createTileMaintenanceRecord(
            tileId,
            'provisioning',
            'repair-orphan',
            now,
            now + TILE_REPAIR_ORPHAN_GRACE_MS,
          ));
          continue;
        }
        if (existing.reason === 'repair-orphan' && existing.phase === 'provisioning') {
          store.put({
            ...existing,
            phase: 'candidate',
            updatedAt: now,
            notBefore: Math.max(existing.notBefore, existing.firstObservedAt + TILE_REPAIR_ORPHAN_GRACE_MS),
          } satisfies TileMaintenanceRecord);
        }
      }
      return {
        referencedTileIds: [...referenced].sort(),
        missingReferencedTileIds,
        orphanTileIds,
        corruptMaintenanceRecords: rows.corruptMaintenanceCount,
      };
    });
  }

  return { inspectPendingSeriesCleanup, retryPendingProjectSeriesCleanupV1, deleteProjectWithTileIntegrity, claimTileDeletion, completeTileDeletion, failTileDeletion, reconcileTileIntegrity };
}
