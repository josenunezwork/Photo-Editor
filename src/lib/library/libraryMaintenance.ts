/** Deferred local maintenance. The Library opener owns and injects every storage capability. */
import { askPhotoConversationKey, clearAskPhotoConversation } from './askPhotoConversations';
import { clearAskPhotoEditMemory } from './askPhotoEditMemory';
import { finishProjectRemovals, journalProjectRemoval, rememberRemovedOriginals, removePhotoPrep } from './projectLeftovers';
import { clearDeletedProjectProgramMemory } from '@/lib/automation/generalImage/programMemoryStorage';
import { isRecord } from '@/lib/guards';
import type { LibraryDocumentRef, LibraryProject } from './types';
import type { ProjectBatchRemovalResult, ProjectDocumentRemovalGuard, ProjectMutationResult, TileDeletionClaim, TileIntegrityReconcileReport } from './libraryDb';
import type { SeriesDraftCleanupV1 as SeriesCleanup } from '@/lib/automation/agent/creativePartner/series/seriesPersistence';
import type { DeferredSeriesDraftCleanupV1 as DeferredCleanup } from '@/lib/automation/project/jobs/database';
import { TILE_DELETE_LEASE_MS, TILE_REPAIR_ORPHAN_GRACE_MS, collectDocumentTileIds, collectProjectTileIds, collectProjectsTileIds,
  createTileMaintenanceRecord, isRemovedByPerson, tileMaintenanceId, tileRetryDelayMs, type TileMaintenanceRecord, type TileMaintenanceReason } from './tileIntegrity';

interface MaintenanceRows {
  values: readonly unknown[];
  projects: LibraryProject[];
  unreadableLinkedTileIds?: ReadonlySet<string>;
  foreignProjectIds?: ReadonlySet<string>;
  maintenance: Map<string, TileMaintenanceRecord>;
  corruptMaintenanceCount: number;
}
interface MaintenancePort {
  transact<T>(action: (rows: MaintenanceRows, store: IDBObjectStore) => T, deleteCreativeProjectId?: string): Promise<T>;
  readRows(): Promise<unknown[]>;
  openLibrary(): Promise<IDBDatabase>;
  deleteCleanupMarker(operationId: string): Promise<void>;
  projectIncarnation(rows: MaintenanceRows, id: string): string | null;
  /** Throws for a project this build cannot fully read, so it is never reported as gone. */
  projectForWrite(rows: MaintenanceRows, id: string): LibraryProject | undefined;
  readProjectIncarnation(id: string): Promise<string | null>;
  projectIncarnationKey(id: string): IDBValidKey;
  projectSyncConsentKey(id: string): IDBValidKey;
  projectSyncOperationKey(id: string): IDBValidKey;
  projectSyncWriteReplayKey(id: string): IDBValidKey;
  seriesCleanupKey(operationId: string): IDBValidKey;
  jsonBytes(value: unknown): number;
  assertProjectStorable(project: LibraryProject): void;
  assertCanAddTileReferences(added: ReadonlySet<string>, maintenance: ReadonlyMap<string, TileMaintenanceRecord>): void;
  cancelMaintenanceForReferences(store: IDBObjectStore, referenced: ReadonlySet<string>): void;
  journalDroppedTiles(store: IDBObjectStore, rows: MaintenanceRows, dropped: ReadonlySet<string>, referencedAfter: ReadonlySet<string>, reason: TileMaintenanceReason, now: number, grace?: number): void;
  pendingError(project: LibraryProject, operationId: string, cause: unknown): Error;
}

/** Module-private composition: importing maintenance alone confers no database access. */
export function createLibraryMaintenance(port: MaintenancePort) {
  /**
   * The exact-capture parser ships in an on-demand chunk install precache
   * excludes. Hydration reads this projection on every boot, so its absence
   * must degrade to unattributed markers, never fail the Library.
   */
  async function loadCapturedCleanupParser(): Promise<((value: unknown) => SeriesCleanup | null) | null> {
    try { return (await import('@/lib/automation/agent/creativePartner/series/seriesPersistence')).parseSeriesDraftCleanupV1; }
    catch { return null; }
  }

  async function inspectPendingSeriesCleanup(markers: readonly unknown[]): Promise<readonly { operationId: string; projectId: string | null }[]> {
    const { parseDeferredSeriesDraftCleanupV1 } = await import('@/lib/automation/project/jobs/database');
    const parseSeriesDraftCleanupV1 = await loadCapturedCleanupParser();
    return markers.flatMap(value => {
      if (!isRecord(value) || !Array.isArray(value.id) || value.id.length !== 2 || value.id[0] !== 'series-cleanup-v1') return [];
      const operationId = String(value.id[1]);
      const deferred = parseDeferredSeriesDraftCleanupV1(value.capture);
      if (deferred) return [{ operationId, projectId: deferred.operationId === operationId ? deferred.projectId : null }];
      const capture = parseSeriesDraftCleanupV1?.(value.capture) ?? null;
      return [{ operationId, projectId: capture && operationId === capture.operationId ? capture.projectId : null }];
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
    reason: TileMaintenanceReason = 'project-delete',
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
        reason,
        now,
        now,
      );
      const expiresAt = now + TILE_DELETE_LEASE_MS;
      const deleting: TileMaintenanceRecord = {
        ...candidate,
        phase: 'deleting',
        reason,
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

  /**
   * A deferred cleanup never touched the sidecar store, so its retry captures
   * first — under the exact incarnation the delete recorded. A project
   * recreated at the same id owns a fresh incarnation, so its rows are skipped
   * by the same fence that protects an online capture.
   */
  async function completeDeferredProjectSeriesCleanup(deferred: DeferredCleanup): Promise<void> {
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    const capture = await automationJobsDatabase.captureSeriesDraftCleanupV1(deferred.projectId, deferred.projectIncarnation);
    if (capture.version !== 'series-draft-cleanup-v1') throw new Error('The series cleanup module is still unavailable.');
    const outcome = await automationJobsDatabase.deleteCapturedSeriesDraftsV1(capture);
    if (outcome.status !== 'completed') throw new Error('The captured series cleanup fence is unavailable.');
    await port.deleteCleanupMarker(deferred.operationId);
  }

  /** Replay immutable captures only; a same-ID replacement is never a retry target. */
  async function retryPendingProjectSeriesCleanupV1(operationIds?: readonly string[]): Promise<{
    completed: number; pending: number; failures: readonly { operationId: string; cause: unknown }[];
  }> {
    const { parseDeferredSeriesDraftCleanupV1 } = await import('@/lib/automation/project/jobs/database');
    const parseSeriesDraftCleanupV1 = await loadCapturedCleanupParser();
    const values = await port.readRows();
    let completed = 0;
    const failures: { operationId: string; cause: unknown }[] = [];
    for (const value of values as unknown[]) {
      if (!isRecord(value) || !Array.isArray(value.id) || value.id.length !== 2 || value.id[0] !== 'series-cleanup-v1') continue;
      const operationId = String(value.id[1]);
      if (operationIds !== undefined && !operationIds.includes(operationId)) continue;
      const deferred = parseDeferredSeriesDraftCleanupV1(value.capture);
      if (deferred) {
        if (deferred.operationId !== operationId) {
          failures.push({ operationId, cause: new Error('The retained series cleanup record is malformed.') });
          continue;
        }
        try { await completeDeferredProjectSeriesCleanup(deferred); completed += 1; }
        catch (cause) { failures.push({ operationId, cause }); }
        continue;
      }
      const capture = parseSeriesDraftCleanupV1?.(value.capture) ?? null;
      if (!capture || operationId !== capture.operationId) {
        failures.push({ operationId, cause: new Error(parseSeriesDraftCleanupV1
          ? 'The retained series cleanup record is malformed.'
          : 'The series cleanup module is unavailable.') });
        continue;
      }
      try { await completeProjectSeriesCleanup(capture); completed += 1; }
      catch (cause) { failures.push({ operationId: capture.operationId, cause }); }
    }
    return { completed, pending: failures.length, failures };
  }

  function journalProjectSeriesCleanup(rows: MaintenanceRows, store: IDBObjectStore, id: string,
    incarnation: string, capture: SeriesCleanup | DeferredCleanup): void {
    if (port.projectIncarnation(rows, id) !== incarnation) throw new Error('The project changed identity before deletion.');
    const pending = rows.values.filter(value => isRecord(value) && Array.isArray(value.id) && value.id[0] === 'series-cleanup-v1');
    if (pending.length >= 100 || pending.reduce<number>((bytes, value) => bytes + port.jsonBytes(value), 0)
      + port.jsonBytes({ id: port.seriesCleanupKey(capture.operationId), capture }) > 1024 * 1024) {
      throw new Error('Retry pending local series cleanup before deleting another project.');
    }
    store.delete(port.projectIncarnationKey(id));
    store.delete(port.projectSyncConsentKey(id));
    store.delete(port.projectSyncOperationKey(id));
    store.delete(port.projectSyncWriteReplayKey(id));
    store.put({ id: port.seriesCleanupKey(capture.operationId), capture });
  }

  interface ProjectDeletionReceipt {
    project: LibraryProject;
    otherProjectIds: string[];
  }
  interface ProjectDeletionCommit extends ProjectDeletionReceipt {
    claims: TileDeletionClaim[];
  }

  function clearCommittedProgramMemory({ project, otherProjectIds }: ProjectDeletionReceipt): void {
    clearDeletedProjectProgramMemory(project.id, project.createdAt, otherProjectIds);
  }

  async function commitProjectDeletionWithClaims(
    id: string,
    leaseOwner: string,
    now: number,
    incarnation: string,
    capture: SeriesCleanup | DeferredCleanup,
    requireDeleted: boolean,
    expectedDeletedAt?: number,
  ): Promise<ProjectDeletionCommit | null> {
    return port.transact((rows, store) => {
      const project = port.projectForWrite(rows, id);
      if (!project) return null;
      if (requireDeleted && (project.deletedAt === undefined || (expectedDeletedAt !== undefined && project.deletedAt !== expectedDeletedAt))) throw new Error('Move this project to Recently deleted before removing it permanently.');
      const projectsAfter = rows.projects.filter((candidate) => candidate.id !== id);
      const dropped = collectProjectTileIds(project);
      const referencedAfter = collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds);
      journalProjectSeriesCleanup(rows, store, id, incarnation, capture);
      store.delete(id);
      journalProjectRemoval(store, rows.values, project);
      const claims = claimDroppedProjectTiles(
        store,
        rows,
        dropped,
        referencedAfter,
        leaseOwner,
        now,
      );
      return { project, claims, otherProjectIds: projectsAfter.map(candidate => candidate.id) };
    }, id);
  }

  async function commitProjectDeletionWithJournal(
    id: string,
    now: number,
    incarnation: string,
    capture: SeriesCleanup | DeferredCleanup,
    requireDeleted: boolean,
    expectedDeletedAt?: number,
  ): Promise<LibraryProject | null> {
    const deletion = await port.transact((rows, store) => {
      const project = port.projectForWrite(rows, id);
      if (!project) return null;
      if (requireDeleted && (project.deletedAt === undefined || (expectedDeletedAt !== undefined && project.deletedAt !== expectedDeletedAt))) throw new Error('Move this project to Recently deleted before removing it permanently.');
      const projectsAfter = rows.projects.filter((candidate) => candidate.id !== id);
      journalProjectSeriesCleanup(rows, store, id, incarnation, capture);
      store.delete(id);
      journalProjectRemoval(store, rows.values, project);
      port.journalDroppedTiles(
        store,
        rows,
        collectProjectTileIds(project),
        collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds),
        'project-delete',
        now,
      );
      return { project, otherProjectIds: projectsAfter.map(candidate => candidate.id) };
    }, id);
    if (deletion) clearCommittedProgramMemory(deletion);
    return deletion?.project ?? null;
  }

  /** Deletes metadata, journals dropped heads/versions, then eagerly drains their physical tiles. */
  async function deleteProjectWithTileIntegrity(
    id: string,
    now = Date.now(),
    expectedIncarnation?: string,
    requireDeleted = false,
    expectedDeletedAt?: number,
  ): Promise<LibraryProject | null> {
    const incarnation = await port.readProjectIncarnation(id);
    if (incarnation === null) return null;
    if (expectedIncarnation !== undefined && incarnation !== expectedIncarnation) return null;
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    const capture = await automationJobsDatabase.captureSeriesDraftCleanupV1(id, incarnation);
    // A deferred capture wrote no fence and stamped no row, so there is nothing
    // to cancel on an abort and nothing to drain on a commit.
    const deferred = capture.version === 'series-draft-cleanup-deferred-v1';
    let project: LibraryProject | null;
    try { project = await deleteProjectWithCapturedCleanup(id, now, incarnation, capture, requireDeleted, expectedDeletedAt); }
    catch (error) {
      if (deferred) throw error;
      try { await automationJobsDatabase.cancelSeriesDraftCleanupV1(capture); }
      catch (cause) { throw Object.assign(new Error('Project deletion did not commit and its series fence could not be released.'), { deletionCause: error, cleanupCause: cause }); }
      throw error;
    }
    if (!project) {
      if (!deferred) await automationJobsDatabase.cancelSeriesDraftCleanupV1(capture);
      return null;
    }
    await finishProjectRemovals(port.openLibrary);
    for (const photo of project.documents) {
      const key = askPhotoConversationKey(project.id, project.createdAt, photo.id);
      clearAskPhotoConversation(key);
      clearAskPhotoEditMemory(key);
    }
    // The deletion is committed and journaled. Report it as the same typed
    // post-commit outcome an unreachable sidecar store produces, so the caller
    // shows the project as deleted with an explicit retryable cleanup.
    if (deferred) throw port.pendingError(project, capture.operationId,
      new Error('The series cleanup module could not be fetched; its cleanup is deferred.'));
    try { await completeProjectSeriesCleanup(capture); }
    catch (cause) { throw port.pendingError(project, capture.operationId, cause); }
    return project;
  }

  async function deleteProjectWithCapturedCleanup(id: string, now: number, incarnation: string,
    capture: SeriesCleanup | DeferredCleanup, requireDeleted: boolean, expectedDeletedAt?: number): Promise<LibraryProject | null> {

    let queueProjectSnapshotDeletion:
      | typeof import('./projectDocuments').withProjectSnapshotDeletionQueue
      | undefined;
    try {
      const projectDocuments = await import('./projectDocuments');
      queueProjectSnapshotDeletion = projectDocuments.withProjectSnapshotDeletionQueue;
    } catch {
      return commitProjectDeletionWithJournal(id, now, incarnation, capture, requireDeleted, expectedDeletedAt);
    }
    if (typeof queueProjectSnapshotDeletion !== 'function') {
      return commitProjectDeletionWithJournal(id, now, incarnation, capture, requireDeleted, expectedDeletedAt);
    }

    let committedProject: LibraryProject | undefined;
    try {
      return await queueProjectSnapshotDeletion(async (deleteSnapshotNow) => {
        const claimNow = Date.now();
        const leaseOwner = `project-delete:${id}:${claimNow}`;
        const deletion = await commitProjectDeletionWithClaims(id, leaseOwner, claimNow, incarnation, capture, requireDeleted, expectedDeletedAt);
        if (!deletion) return null;
        committedProject = deletion.project;
        clearCommittedProgramMemory(deletion);
        await drainProjectTileDeletions(deletion.claims, deleteSnapshotNow);
        return deletion.project;
      });
    } catch (error) {
      if (committedProject) return committedProject;
      throw error;
    }
  }

  async function resolveSnapshotDeletionQueue(): Promise<
    typeof import('./projectDocuments').withProjectSnapshotDeletionQueue | undefined
  > {
    try {
      const projectDocuments = await import('./projectDocuments');
      return typeof projectDocuments.withProjectSnapshotDeletionQueue === 'function'
        ? projectDocuments.withProjectSnapshotDeletionQueue
        : undefined;
    } catch {
      return undefined;
    }
  }

  function replaceProjectRow(projects: LibraryProject[], next: LibraryProject): LibraryProject[] {
    return projects.map((candidate) => (candidate.id === next.id ? next : candidate));
  }

  /**
   * Removes one document ref, claims newly unreferenced head/version tiles in the
   * same metadata transaction, and immediately drains their physical storage so
   * storage meters and blocked saves/imports see freed capacity without reload.
   */
  async function removeProjectDocumentWithTileIntegrity(
    projectId: string, documentId: string, updatedAt: number, now = Date.now(), guard?: ProjectDocumentRemovalGuard,
  ): Promise<ProjectMutationResult> {
    const result = await removeProjectDocument(projectId, documentId, updatedAt, now, guard);
    if (result.status === 'changed') {
      await removePhotoPrep(result.project, [documentId]);
      const key = askPhotoConversationKey(projectId, result.project.createdAt, documentId);
      clearAskPhotoConversation(key);
      clearAskPhotoEditMemory(key);
    }
    return result;
  }

  /**
   * Removes a batch of document refs in a single metadata transaction with the
   * exact same guard checks and tile-unreference/drain guarantees as
   * {@link removeProjectDocumentWithTileIntegrity}. With `pixelsStay` the photos' pixels are left for a later sweep, not
   * before that many milliseconds, so that Redo can put them back.
   */
  async function removeProjectDocumentsWithTileIntegrity(
    projectId: string,
    documentIds: readonly string[],
    updatedAt: number,
    now = Date.now(),
    guards?: ReadonlyMap<string, ProjectDocumentRemovalGuard> | ProjectDocumentRemovalGuard,
    pixelsStay?: number,
  ): Promise<ProjectBatchRemovalResult> {
    const result = await removeProjectDocuments(projectId, documentIds, updatedAt, now, guards, pixelsStay);
    if (result.status === 'changed') {
      await removePhotoPrep(result.project, result.removedIds);
      for (const documentId of result.removedIds) {
        const key = askPhotoConversationKey(projectId, result.project.createdAt, documentId);
        clearAskPhotoConversation(key);
        clearAskPhotoEditMemory(key);
      }
    }
    return result;
  }

  function runRemovalGuards(
    project: LibraryProject,
    removed: readonly LibraryProject['documents'][number][],
    guards?: ReadonlyMap<string, ProjectDocumentRemovalGuard> | ProjectDocumentRemovalGuard,
  ): void {
    if (!guards) return;
    if (typeof guards === 'function') {
      guards(project);
      return;
    }
    for (const document of removed) {
      guards.get(document.id)?.(project);
    }
  }

  async function removeProjectDocuments(
    projectId: string,
    documentIds: readonly string[],
    updatedAt: number,
    now = Date.now(),
    guards?: ReadonlyMap<string, ProjectDocumentRemovalGuard> | ProjectDocumentRemovalGuard,
    pixelsStay?: number,
  ): Promise<ProjectBatchRemovalResult> {
    const requested = new Set(documentIds);
    const queueDeletion = pixelsStay ? undefined : await resolveSnapshotDeletionQueue();
    if (!queueDeletion) {
      return port.transact((rows, store) => {
        const project = port.projectForWrite(rows, projectId);
        if (!project) return { status: 'missing', removedIds: [] } as const;
        const removed = project.documents.filter((document) => requested.has(document.id));
        if (removed.length === 0) return { status: 'no-op', project, removedIds: [] } as const;
        runRemovalGuards(project, removed, guards);
        const removedIds = removed.map((document) => document.id);
        const removedSet = new Set(removedIds);
        const next = {
          ...project,
          updatedAt: Math.max(updatedAt, project.updatedAt + 1),
          documents: project.documents.filter((document) => !removedSet.has(document.id)),
        };
        port.assertProjectStorable(next);
        const projectsAfter = replaceProjectRow(rows.projects, next);
        store.put(next);
        rememberRemovedOriginals(store, rows.values, project, removed);
        port.journalDroppedTiles(
          store,
          rows,
          collectProjectTileIds({ ...project, documents: removed }),
          collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds),
          'document-remove',
          now,
          pixelsStay,
        );
        return { status: 'changed', project: next, removedIds } as const;
      });
    }

    let committedResult: ProjectBatchRemovalResult | undefined;
    try {
      return await queueDeletion(async (deleteSnapshotNow) => {
        const claimNow = Date.now();
        const leaseOwner = `document-remove-batch:${projectId}:${claimNow}`;
        const outcome = await port.transact((rows, store) => {
          const project = port.projectForWrite(rows, projectId);
          if (!project) return { result: { status: 'missing', removedIds: [] } as const, claims: [] as TileDeletionClaim[] };
          const removed = project.documents.filter((document) => requested.has(document.id));
          if (removed.length === 0) return { result: { status: 'no-op', project, removedIds: [] } as const, claims: [] as TileDeletionClaim[] };
          runRemovalGuards(project, removed, guards);
          const removedIds = removed.map((document) => document.id);
          const removedSet = new Set(removedIds);
          const next = {
            ...project,
            updatedAt: Math.max(updatedAt, project.updatedAt + 1),
            documents: project.documents.filter((document) => !removedSet.has(document.id)),
          };
          port.assertProjectStorable(next);
          const projectsAfter = replaceProjectRow(rows.projects, next);
          store.put(next);
          rememberRemovedOriginals(store, rows.values, project, removed);
          const claims = claimDroppedProjectTiles(
            store,
            rows,
            collectProjectTileIds({ ...project, documents: removed }),
            collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds),
            leaseOwner,
            claimNow,
            'document-remove',
          );
          return { result: { status: 'changed', project: next, removedIds } as const, claims };
        });
        committedResult = outcome.result;
        if (outcome.claims.length > 0) {
          await drainProjectTileDeletions(outcome.claims, deleteSnapshotNow);
        }
        return outcome.result;
      });
    } catch (error) {
      if (committedResult) return committedResult;
      throw error;
    }
  }

  async function removeProjectDocument(
    projectId: string,
    documentId: string,
    updatedAt: number,
    now = Date.now(),
    guard?: ProjectDocumentRemovalGuard,
  ): Promise<ProjectMutationResult> {
    const queueDeletion = await resolveSnapshotDeletionQueue();
    if (!queueDeletion) {
      return port.transact((rows, store) => {
        const project = port.projectForWrite(rows, projectId);
        if (!project) return { status: 'missing' } as const;
        const removed = project.documents.find((document) => document.id === documentId);
        if (!removed) return { status: 'no-op', project } as const;
        guard?.(project);
        const next = {
          ...project,
          updatedAt: Math.max(updatedAt, project.updatedAt + 1),
          documents: project.documents.filter((document) => document.id !== documentId),
        };
        port.assertProjectStorable(next);
        const projectsAfter = replaceProjectRow(rows.projects, next);
        store.put(next);
        rememberRemovedOriginals(store, rows.values, project, [removed]);
        port.journalDroppedTiles(
          store,
          rows,
          collectProjectTileIds({ ...project, documents: [removed] }),
          collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds),
          'document-remove',
          now,
        );
        return { status: 'changed', project: next } as const;
      });
    }

    let committedResult: ProjectMutationResult | undefined;
    try {
      return await queueDeletion(async (deleteSnapshotNow) => {
        const claimNow = Date.now();
        const leaseOwner = `document-remove:${projectId}:${documentId}:${claimNow}`;
        const outcome = await port.transact((rows, store) => {
          const project = port.projectForWrite(rows, projectId);
          if (!project) return { result: { status: 'missing' } as const, claims: [] as TileDeletionClaim[] };
          const removed = project.documents.find((document) => document.id === documentId);
          if (!removed) return { result: { status: 'no-op', project } as const, claims: [] as TileDeletionClaim[] };
          guard?.(project);
          const next = {
            ...project,
            updatedAt: Math.max(updatedAt, project.updatedAt + 1),
            documents: project.documents.filter((document) => document.id !== documentId),
          };
          port.assertProjectStorable(next);
          const projectsAfter = replaceProjectRow(rows.projects, next);
          store.put(next);
          rememberRemovedOriginals(store, rows.values, project, [removed]);
          const claims = claimDroppedProjectTiles(
            store,
            rows,
            collectProjectTileIds({ ...project, documents: [removed] }),
            collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds),
            leaseOwner,
            claimNow,
            'document-remove',
          );
          return { result: { status: 'changed', project: next } as const, claims };
        });
        committedResult = outcome.result;
        if (outcome.claims.length > 0) {
          await drainProjectTileDeletions(outcome.claims, deleteSnapshotNow);
        }
        return outcome.result;
      });
    } catch (error) {
      if (committedResult) return committedResult;
      throw error;
    }
  }

  /**
   * Mutates project tile references and immediately drains any dropped unreferenced
   * tiles (such as evicted versions) inside the snapshot deletion queue.
   */
  async function mutateProjectTileReferencesWithTileIntegrity(
    projectId: string,
    transform: (project: LibraryProject) => LibraryProject | null,
    reason: TileMaintenanceReason,
    now = Date.now(),
  ): Promise<ProjectMutationResult> {
    const queueDeletion = await resolveSnapshotDeletionQueue();
    if (!queueDeletion) {
      return port.transact((rows, store) => {
        const project = port.projectForWrite(rows, projectId);
        if (!project) return { status: 'missing' } as const;
        const next = transform(project);
        if (!next || next === project) return { status: 'no-op', project } as const;
        if (next.id !== projectId) throw new Error('A library project mutation cannot change the project id.');
        port.assertProjectStorable(next);
        const beforeIds = collectProjectTileIds(project);
        const afterIds = collectProjectTileIds(next);
        const added = new Set([...afterIds].filter((id) => !beforeIds.has(id)));
        const dropped = new Set([...beforeIds].filter((id) => !afterIds.has(id)));
        port.assertCanAddTileReferences(added, rows.maintenance);
        const projectsAfter = replaceProjectRow(rows.projects, next);
        store.put(next);
        port.cancelMaintenanceForReferences(store, afterIds);
        port.journalDroppedTiles(store, rows, dropped, collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds), reason, now);
        return { status: 'changed', project: next } as const;
      });
    }

    let committedResult: ProjectMutationResult | undefined;
    try {
      return await queueDeletion(async (deleteSnapshotNow) => {
        const claimNow = Date.now();
        const leaseOwner = `${reason}:${projectId}:${claimNow}`;
        const outcome = await port.transact((rows, store) => {
          const project = port.projectForWrite(rows, projectId);
          if (!project) return { result: { status: 'missing' } as const, claims: [] as TileDeletionClaim[] };
          const next = transform(project);
          if (!next || next === project) return { result: { status: 'no-op', project } as const, claims: [] as TileDeletionClaim[] };
          if (next.id !== projectId) throw new Error('A library project mutation cannot change the project id.');
          port.assertProjectStorable(next);
          const beforeIds = collectProjectTileIds(project);
          const afterIds = collectProjectTileIds(next);
          const added = new Set([...afterIds].filter((id) => !beforeIds.has(id)));
          const dropped = new Set([...beforeIds].filter((id) => !afterIds.has(id)));
          port.assertCanAddTileReferences(added, rows.maintenance);
          const projectsAfter = replaceProjectRow(rows.projects, next);
          store.put(next);
          port.cancelMaintenanceForReferences(store, afterIds);
          const claims = dropped.size > 0
            ? claimDroppedProjectTiles(store, rows, dropped, collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds), leaseOwner, claimNow, reason)
            : [];
          return { result: { status: 'changed', project: next } as const, claims };
        });
        committedResult = outcome.result;
        if (outcome.claims.length > 0) {
          await drainProjectTileDeletions(outcome.claims, deleteSnapshotNow);
        }
        return outcome.result;
      });
    } catch (error) {
      if (committedResult) return committedResult;
      throw error;
    }
  }

  async function claimTileDeletion(
    leaseOwner: string,
    now = Date.now(),
  ): Promise<TileDeletionClaim | null> {
    if (!leaseOwner) throw new Error('A tile deletion claim requires a lease owner.');
    return port.transact((rows, store) => {
      const referenced = collectProjectsTileIds(rows.projects, rows.unreadableLinkedTileIds);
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
      const referenced = collectProjectsTileIds(rows.projects, rows.unreadableLinkedTileIds);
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
   * durably happened. Hydration reconciliation remains the crash-recovery path. Returns how many are deleted.
   */
  async function drainProjectTileDeletions(
    claims: readonly TileDeletionClaim[],
    deleteSnapshotNow: (tileDocumentId: string) => Promise<void>,
  ): Promise<number> {
    let deleted = 0;
    let pending = [...claims];
    while (pending.length > 0) {
      let renewed: TileDeletionClaim[];
      try {
        renewed = await renewTileDeletionClaims(pending, Date.now());
      } catch {
        return deleted;
      }
      const claim = renewed[0];
      if (!claim) return deleted;
      pending = renewed.slice(1);
      try {
        await deleteSnapshotNow(claim.tileDocumentId);
        deleted += 1;
      } catch {
        try {
          await failTileDeletion(claim.tileDocumentId, claim.fence, Date.now());
        } catch {
          return deleted;
        }
        continue;
      }
      try {
        await completeTileDeletion(claim.tileDocumentId, claim.fence);
      } catch {
        return deleted;
      }
    }
    return deleted;
  }

  /** Frees what a person took away before its time: all of it, or only these tiles, `most` at a time. Returns how many are deleted: a caller may ask again until fewer are. */
  async function releaseRemovedTiles(
    deleteSnapshotNow: (tileDocumentId: string) => Promise<void>,
    most: number,
    only?: ReadonlySet<string>,
  ): Promise<number> {
    const now = Date.now();
    const claims = await port.transact((rows, store) => claimDroppedProjectTiles(
      store,
      rows,
      new Set([...rows.maintenance.values()].filter(isRemovedByPerson).map(record => record.tileDocumentId).filter(id => !only || only.has(id)).slice(0, most)),
      collectProjectsTileIds(rows.projects, rows.unreadableLinkedTileIds),
      `taken-out:${crypto.randomUUID()}`,
      now,
      'document-remove',
    ));
    return drainProjectTileDeletions(claims, deleteSnapshotNow);
  }

  /**
   * Redo of added photos: all of them or none. Null when a picture is gone or going. The waiting row proves that it is
   * still stored, and is read in the transaction that takes it back, so no other window can free it in between.
   */
  async function putBackTakenOutDocuments(
    projectId: string,
    refs: readonly LibraryDocumentRef[],
    now: number,
  ): Promise<ProjectMutationResult | null> {
    return port.transact((rows, store) => {
      const project = port.projectForWrite(rows, projectId);
      if (!project) return { status: 'missing' } as const;
      if (project.deletedAt !== undefined) return { status: 'no-op', project } as const;
      const back = collectDocumentTileIds(refs);
      const referenced = collectProjectsTileIds(rows.projects, rows.unreadableLinkedTileIds);
      for (const id of back) {
        const row = rows.maintenance.get(id);
        if (!referenced.has(id) && (!row || row.phase === 'deleting')) return null;
      }
      const next = { ...project, updatedAt: Math.max(now, project.updatedAt + 1), documents: [...project.documents, ...refs] };
      port.assertProjectStorable(next);
      store.put(next);
      port.cancelMaintenanceForReferences(store, back);
      return { status: 'changed', project: next } as const;
    });
  }

  async function reconcileTileIntegrity(
    physicalTileIds: readonly string[],
    now = Date.now(),
  ): Promise<TileIntegrityReconcileReport> {
    void finishProjectRemovals(port.openLibrary);
    const physical = new Set(physicalTileIds);
    return port.transact((rows, store) => {
      const referenced = collectProjectsTileIds(rows.projects, rows.unreadableLinkedTileIds);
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

  return {
    inspectPendingSeriesCleanup,
    retryPendingProjectSeriesCleanupV1,
    deleteProjectWithTileIntegrity,
    removeProjectDocumentWithTileIntegrity,
    removeProjectDocumentsWithTileIntegrity,
    mutateProjectTileReferencesWithTileIntegrity,
    claimTileDeletion,
    completeTileDeletion,
    failTileDeletion,
    releaseRemovedTiles,
    putBackTakenOutDocuments,
    reconcileTileIntegrity,
  };
}
