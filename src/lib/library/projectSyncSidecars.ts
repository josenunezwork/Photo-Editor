import { isRecord } from '@/lib/guards';

import type {
  ProjectSyncAuthorityStateV1,
  ProjectSyncConsentV1,
  ProjectSyncDeleteFenceV2,
  ProjectSyncFenceV1,
  ProjectSyncMutationResultV1,
  ProjectSyncOperationReservationV2,
  ProjectSyncOperationV2,
  ProjectSyncWriteReplayV2,
} from './libraryDb';
import type { LibraryProject, LibraryProjectSyncMeta } from './types';

interface ProjectSyncRows {
  readonly values: readonly unknown[];
  readonly projects: LibraryProject[];
  readonly unreadableLinkedProjects?: ReadonlyMap<string, LibraryProject>;
  readonly foreignProjectIds?: ReadonlySet<string>;
}

interface ProjectSyncSidecarPort {
  transact<T>(action: (rows: ProjectSyncRows, store: IDBObjectStore) => T): Promise<T>;
  assertProjectStorable(project: LibraryProject): void;
  projectIncarnation(rows: ProjectSyncRows, projectId: string): string | null;
  projectIncarnationKey(projectId: string): IDBValidKey;
  consentKey(projectId: string): IDBValidKey;
  operationKey(projectId: string): IDBValidKey;
  replayKey(projectId: string): IDBValidKey;
}

const UUID_V1 = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_V1 = /^[0-9a-f]{64}$/;
const PROJECT_SYNC_CONSENT_KEYS_V1 = [
  'id', 'version', 'projectIncarnation', 'boundUserId', 'consentEpoch', 'enabled',
] as const;
const PROJECT_SYNC_OPERATION_KEYS_V2 = [
  'id', 'version', 'projectIncarnation', 'boundUserId', 'consentEpoch', 'operationId', 'kind',
  'requestFingerprint',
] as const;
const PROJECT_SYNC_WRITE_REPLAY_KEYS_V2 = [
  'id', 'version', 'boundUserId', 'operationId', 'projectUpdatedAt', 'request',
] as const;
const PROJECT_SYNC_WRITE_REQUEST_KEYS_V2 = [
  'version', 'projectId', 'expected', 'explicitCreate', 'manifest',
] as const;
const PROJECT_SYNC_WRITE_EXPECTED_KEYS_V2 = ['generation', 'rev', 'exists'] as const;
const PROJECT_SYNC_WRITE_MANIFEST_KEYS_V2 = ['documentId', 'sha256', 'byteLength'] as const;

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function hasExactOwnDataKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && expected.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return keys.includes(key) && descriptor !== undefined && 'value' in descriptor;
  });
}

function isProjectSyncConsentKeyV1(value: unknown, projectId?: string): boolean {
  return Array.isArray(value) && value.length === 2 && value[0] === 'project-sync-consent-v1'
    && typeof value[1] === 'string' && (projectId === undefined || value[1] === projectId);
}

function parseProjectSyncConsentV1(value: unknown, projectId?: string): ProjectSyncConsentV1 | null {
  if (!isRecord(value) || !isProjectSyncConsentKeyV1(value.id, projectId)
    || !hasExactOwnDataKeys(value, PROJECT_SYNC_CONSENT_KEYS_V1)) return null;
  if (value.version !== 'project-sync-consent-v1'
    || typeof value.projectIncarnation !== 'string' || !UUID_V1.test(value.projectIncarnation)
    || typeof value.boundUserId !== 'string' || !UUID_V1.test(value.boundUserId)
    || typeof value.consentEpoch !== 'string' || !UUID_V1.test(value.consentEpoch)
    || typeof value.enabled !== 'boolean') return null;
  if (utf8ByteLength(JSON.stringify(value)) > 1024) return null;
  return value as unknown as ProjectSyncConsentV1;
}

function rawProjectSyncConsentV1(rows: ProjectSyncRows, projectId: string): unknown {
  return rows.values.find((value) => isRecord(value) && isProjectSyncConsentKeyV1(value.id, projectId));
}

function readProjectSyncConsentV1(rows: ProjectSyncRows, projectId: string): ProjectSyncConsentV1 | null {
  return parseProjectSyncConsentV1(rawProjectSyncConsentV1(rows, projectId), projectId);
}

function isProjectSyncOperationKeyV2(value: unknown, projectId?: string): boolean {
  return Array.isArray(value) && value.length === 2 && value[0] === 'project-sync-operation-v2'
    && typeof value[1] === 'string' && (projectId === undefined || value[1] === projectId);
}

function parseProjectSyncOperationV2(value: unknown, projectId?: string): ProjectSyncOperationV2 | null {
  if (!isRecord(value) || !isProjectSyncOperationKeyV2(value.id, projectId)
    || !hasExactOwnDataKeys(value, PROJECT_SYNC_OPERATION_KEYS_V2)) return null;
  if (value.version !== 'project-sync-operation-v2'
    || (value.projectIncarnation !== null
      && (typeof value.projectIncarnation !== 'string' || !UUID_V1.test(value.projectIncarnation)))
    || typeof value.boundUserId !== 'string' || !UUID_V1.test(value.boundUserId)
    || (value.consentEpoch !== null
      && (typeof value.consentEpoch !== 'string' || !UUID_V1.test(value.consentEpoch)))
    || typeof value.operationId !== 'string' || !UUID_V1.test(value.operationId)
    || (value.kind !== 'write' && value.kind !== 'delete')
    || typeof value.requestFingerprint !== 'string' || !SHA256_V1.test(value.requestFingerprint)) return null;
  if ((value.kind === 'write' && (value.projectIncarnation === null || value.consentEpoch === null))
    || utf8ByteLength(JSON.stringify(value)) > 1024) return null;
  return value as unknown as ProjectSyncOperationV2;
}

function readProjectSyncOperationV2(rows: ProjectSyncRows, projectId: string): ProjectSyncOperationV2 | null {
  const raw = rows.values.find((value) => isRecord(value) && isProjectSyncOperationKeyV2(value.id, projectId));
  return parseProjectSyncOperationV2(raw, projectId);
}

function parseProjectSyncWriteReplayV2(value: unknown, projectId: string): ProjectSyncWriteReplayV2 | null {
  if (!isRecord(value) || !hasExactOwnDataKeys(value, PROJECT_SYNC_WRITE_REPLAY_KEYS_V2)
    || !Array.isArray(value.id) || value.id.length !== 2
    || value.id[0] !== 'project-sync-write-replay-v2' || value.id[1] !== projectId
    || value.version !== 'project-sync-write-replay-v2'
    || typeof value.boundUserId !== 'string' || !UUID_V1.test(value.boundUserId)
    || typeof value.operationId !== 'string' || !UUID_V1.test(value.operationId)
    || typeof value.projectUpdatedAt !== 'number' || !Number.isSafeInteger(value.projectUpdatedAt)
    || !isRecord(value.request) || !hasExactOwnDataKeys(value.request, PROJECT_SYNC_WRITE_REQUEST_KEYS_V2)) return null;
  const request = value.request;
  if (request.version !== 'project-backup-write-v2' || request.projectId !== projectId
    || typeof request.explicitCreate !== 'boolean' || !Array.isArray(request.manifest)
    || request.manifest.length > 64) return null;
  if (request.expected !== null && (!isRecord(request.expected)
    || !hasExactOwnDataKeys(request.expected, PROJECT_SYNC_WRITE_EXPECTED_KEYS_V2)
    || typeof request.expected.generation !== 'string' || !UUID_V1.test(request.expected.generation)
    || typeof request.expected.rev !== 'number' || !Number.isSafeInteger(request.expected.rev)
    || request.expected.rev < 0 || typeof request.expected.exists !== 'boolean')) return null;
  if (!request.manifest.every((item) => isRecord(item)
    && hasExactOwnDataKeys(item, PROJECT_SYNC_WRITE_MANIFEST_KEYS_V2)
    && typeof item.documentId === 'string' && item.documentId.length > 0 && item.documentId.length <= 512
    && typeof item.sha256 === 'string' && SHA256_V1.test(item.sha256)
    && typeof item.byteLength === 'number' && Number.isSafeInteger(item.byteLength)
    && item.byteLength > 0)) return null;
  if (utf8ByteLength(JSON.stringify(value)) > 32 * 1024) return null;
  return value as unknown as ProjectSyncWriteReplayV2;
}

function sameProjectSyncMetaV1(
  left: LibraryProjectSyncMeta | undefined,
  right: LibraryProjectSyncMeta | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.enabled === right.enabled && left.syncedAt === right.syncedAt
    && left.remoteRev === right.remoteRev && left.lastError === right.lastError
    && left.replacedRemoteAt === right.replacedRemoteAt
    && left.remoteCopyState === right.remoteCopyState
    && JSON.stringify(left.acknowledgedDocuments) === JSON.stringify(right.acknowledgedDocuments);
}

/** Optional Cloud policy composed only with the Library owner's closed transaction port. */
export function createProjectSyncSidecars(port: ProjectSyncSidecarPort) {
  function authorityFromRowsV1(
    rows: ProjectSyncRows,
    accountId: string,
    projectId: string,
  ): ProjectSyncAuthorityStateV1 {
    const project = rows.projects.find((candidate) => candidate.id === projectId);
    if (!project) return { status: 'missing' };
    const raw = rawProjectSyncConsentV1(rows, projectId);
    if (raw === undefined) return { status: 'local-only', project, reason: 'missing-consent' };
    const consent = parseProjectSyncConsentV1(raw, projectId);
    if (!consent) return { status: 'local-only', project, reason: 'malformed-consent' };
    if (consent.boundUserId !== accountId) return { status: 'local-only', project, reason: 'account-mismatch' };
    const incarnation = port.projectIncarnation(rows, projectId);
    if (incarnation === null || incarnation !== consent.projectIncarnation) {
      return { status: 'local-only', project, reason: 'incarnation-mismatch' };
    }
    if (!consent.enabled) return { status: 'local-only', project, reason: 'disabled' };
    return {
      status: 'enabled',
      project,
      fence: {
        projectId,
        projectIncarnation: incarnation,
        boundUserId: consent.boundUserId,
        consentEpoch: consent.consentEpoch,
        projectUpdatedAt: project.updatedAt,
        expectedSync: project.sync,
      },
    };
  }

  function conflictForFenceV1(
    rows: ProjectSyncRows,
    fence: ProjectSyncFenceV1,
  ): ProjectSyncMutationResultV1 | null {
    const project = rows.projects.find((candidate) => candidate.id === fence.projectId);
    if (!project) return { status: 'missing' };
    const raw = rawProjectSyncConsentV1(rows, fence.projectId);
    const consent = parseProjectSyncConsentV1(raw, fence.projectId);
    if (raw !== undefined && !consent) return { status: 'conflict', project, reason: 'malformed-consent' };
    if (!consent || !consent.enabled) return { status: 'conflict', project, reason: 'disabled' };
    if (consent.boundUserId !== fence.boundUserId) return { status: 'conflict', project, reason: 'account-mismatch' };
    const incarnation = port.projectIncarnation(rows, fence.projectId);
    if (incarnation !== fence.projectIncarnation || consent.projectIncarnation !== fence.projectIncarnation
      || consent.consentEpoch !== fence.consentEpoch) {
      return { status: 'conflict', project, reason: 'incarnation-mismatch' };
    }
    if (project.updatedAt !== fence.projectUpdatedAt) return { status: 'conflict', project, reason: 'project-changed' };
    if (!sameProjectSyncMetaV1(project.sync, fence.expectedSync)) return { status: 'conflict', project, reason: 'sync-changed' };
    return null;
  }

  function projectSyncWriteReplayV2(
    accountId: string,
    projectId: string,
    operationId: string,
    writeReplay: { readonly projectUpdatedAt: number; readonly request: ProjectSyncWriteReplayV2['request'] },
  ): ProjectSyncWriteReplayV2 {
    const value: ProjectSyncWriteReplayV2 = {
      id: port.replayKey(projectId) as ['project-sync-write-replay-v2', string],
      version: 'project-sync-write-replay-v2',
      boundUserId: accountId,
      operationId,
      projectUpdatedAt: writeReplay.projectUpdatedAt,
      request: writeReplay.request,
    };
    const parsed = parseProjectSyncWriteReplayV2(value, projectId);
    if (!parsed) throw new Error('The Cloud backup replay snapshot is malformed.');
    return parsed;
  }

  async function readAuthority(accountId: string, projectId: string): Promise<ProjectSyncAuthorityStateV1> {
    return port.transact((rows) => authorityFromRowsV1(rows, accountId, projectId));
  }

  async function readDeleteFence(accountId: string, projectId: string): Promise<ProjectSyncDeleteFenceV2 | null> {
    return port.transact((rows) => {
      const authority = authorityFromRowsV1(rows, accountId, projectId);
      if (authority.status !== 'local-only' || authority.reason !== 'disabled') return null;
      const consent = readProjectSyncConsentV1(rows, projectId);
      const incarnation = port.projectIncarnation(rows, projectId);
      if (!consent || incarnation !== consent.projectIncarnation) return null;
      return {
        mode: 'disabled-delete',
        projectId,
        projectIncarnation: consent.projectIncarnation,
        boundUserId: consent.boundUserId,
        consentEpoch: consent.consentEpoch,
        projectUpdatedAt: authority.project.updatedAt,
        expectedSync: authority.project.sync,
      };
    });
  }

  async function loadAuthorities(accountId: string): Promise<readonly ProjectSyncAuthorityStateV1[]> {
    return port.transact((rows) => rows.projects.map((project) => authorityFromRowsV1(rows, accountId, project.id)));
  }

  async function beginConsent(accountId: string, projectId: string): Promise<ProjectSyncMutationResultV1> {
    if (!UUID_V1.test(accountId)) throw new Error('Cloud backup requires a valid account id.');
    return port.transact((rows, store) => {
      const project = rows.projects.find((candidate) => candidate.id === projectId);
      if (!project) return { status: 'missing' };
      port.assertProjectStorable(project);
      const incarnation = port.projectIncarnation(rows, projectId) ?? crypto.randomUUID();
      const nextSync: LibraryProjectSyncMeta = {
        enabled: true, syncedAt: null, remoteRev: null, lastError: null, replacedRemoteAt: null,
      };
      const next = { ...project, sync: nextSync };
      const authority: ProjectSyncConsentV1 = {
        id: port.consentKey(projectId) as ['project-sync-consent-v1', string],
        version: 'project-sync-consent-v1',
        projectIncarnation: incarnation,
        boundUserId: accountId,
        consentEpoch: crypto.randomUUID(),
        enabled: true,
      };
      port.assertProjectStorable(next);
      store.put({ id: port.projectIncarnationKey(projectId), incarnation });
      store.put(authority);
      store.put(next);
      return { status: 'changed', project: next, authority };
    });
  }

  async function reserveOperation(
    accountId: string,
    projectId: string,
    kind: 'write' | 'delete',
    requestFingerprint: string,
    fence: ProjectSyncFenceV1 | ProjectSyncDeleteFenceV2 | null,
    writeReplay?: { readonly projectUpdatedAt: number; readonly request: ProjectSyncWriteReplayV2['request'] },
  ): Promise<ProjectSyncOperationReservationV2> {
    if (!UUID_V1.test(accountId) || !SHA256_V1.test(requestFingerprint)) {
      throw new Error('The Cloud backup operation identity is malformed.');
    }
    if (kind === 'write' && (fence === null || 'mode' in fence)) {
      throw new Error('A Cloud backup write requires an exact consent fence.');
    }
    if (writeReplay !== undefined && (kind !== 'write'
      || writeReplay.projectUpdatedAt !== fence?.projectUpdatedAt)) {
      throw new Error('The Cloud backup replay snapshot does not match its write fence.');
    }
    if (fence !== null && (fence.projectId !== projectId || fence.boundUserId !== accountId)) {
      throw new Error('The Cloud backup operation fence does not match its owner.');
    }
    return port.transact((rows, store) => {
      if (fence !== null && !('mode' in fence)) {
        const conflict = conflictForFenceV1(rows, fence);
        if (conflict) {
          if (conflict.status === 'missing') return { status: 'missing' };
          if (conflict.status === 'conflict') return { status: 'conflict', reason: conflict.reason };
          throw new Error('The Cloud backup consent fence returned an invalid result.');
        }
      } else if (fence !== null) {
        const project = rows.projects.find((candidate) => candidate.id === projectId);
        if (!project) return { status: 'missing' };
        const consent = readProjectSyncConsentV1(rows, projectId);
        const incarnation = port.projectIncarnation(rows, projectId);
        if (!consent || consent.enabled || consent.boundUserId !== fence.boundUserId
          || consent.projectIncarnation !== fence.projectIncarnation
          || consent.consentEpoch !== fence.consentEpoch || incarnation !== fence.projectIncarnation
          || project.updatedAt !== fence.projectUpdatedAt
          || !sameProjectSyncMetaV1(project.sync, fence.expectedSync)) {
          return { status: 'conflict', reason: !consent ? 'malformed-consent' : 'disabled' };
        }
      } else if (rows.unreadableLinkedProjects?.has(projectId) || rows.foreignProjectIds?.has(projectId) || rows.projects.some((project) => project.id === projectId)) {
        return { status: 'conflict', reason: 'disabled' };
      }
      const existing = readProjectSyncOperationV2(rows, projectId);
      const projectIncarnation = fence?.projectIncarnation ?? null;
      const consentEpoch = fence?.consentEpoch ?? null;
      if (existing && existing.boundUserId === accountId
        && existing.projectIncarnation === projectIncarnation && existing.consentEpoch === consentEpoch
        && existing.kind === kind && existing.requestFingerprint === requestFingerprint) {
        if (writeReplay) store.put(projectSyncWriteReplayV2(accountId, projectId, existing.operationId, writeReplay));
        return { status: 'ready', operation: existing, reused: true };
      }
      if (existing?.boundUserId !== undefined && existing.boundUserId !== accountId) {
        return { status: 'conflict', reason: 'account-mismatch' };
      }
      if (existing) return { status: 'occupied', operation: existing };
      const operation: ProjectSyncOperationV2 = {
        id: port.operationKey(projectId) as ['project-sync-operation-v2', string],
        version: 'project-sync-operation-v2', projectIncarnation, boundUserId: accountId, consentEpoch,
        operationId: crypto.randomUUID(), kind, requestFingerprint,
      };
      store.put(operation);
      if (writeReplay) store.put(projectSyncWriteReplayV2(accountId, projectId, operation.operationId, writeReplay));
      return { status: 'ready', operation, reused: false };
    });
  }

  async function clearOperation(projectId: string, accountId: string, operationId: string): Promise<boolean> {
    if (!UUID_V1.test(accountId) || !UUID_V1.test(operationId)) return false;
    return port.transact((rows, store) => {
      const operation = readProjectSyncOperationV2(rows, projectId);
      if (!operation || operation.operationId !== operationId) return false;
      if (operation.boundUserId !== accountId) return false;
      store.delete(port.operationKey(projectId));
      store.delete(port.replayKey(projectId));
      return true;
    });
  }

  async function readWriteReplay(accountId: string, projectId: string): Promise<ProjectSyncWriteReplayV2 | null> {
    return port.transact((rows) => {
      const operation = readProjectSyncOperationV2(rows, projectId);
      const replay = parseProjectSyncWriteReplayV2(
        rows.values.find((value) => isRecord(value) && Array.isArray(value.id)
          && value.id[0] === 'project-sync-write-replay-v2' && value.id[1] === projectId),
        projectId,
      );
      const authority = authorityFromRowsV1(rows, accountId, projectId);
      return authority.status === 'enabled' && operation?.kind === 'write'
        && operation.boundUserId === accountId
        && operation.projectIncarnation === authority.fence.projectIncarnation
        && operation.consentEpoch === authority.fence.consentEpoch
        && replay?.boundUserId === accountId && replay.operationId === operation.operationId
        && replay.projectUpdatedAt === authority.project.updatedAt ? replay : null;
    });
  }

  async function readOperation(accountId: string, projectId: string): Promise<ProjectSyncOperationV2 | null> {
    return port.transact((rows) => {
      const operation = readProjectSyncOperationV2(rows, projectId);
      return operation?.boundUserId === accountId ? operation : null;
    });
  }

  async function disableConsent(
    fence: ProjectSyncFenceV1,
    nextSync: LibraryProjectSyncMeta,
  ): Promise<ProjectSyncMutationResultV1> {
    return port.transact((rows, store) => {
      const conflict = conflictForFenceV1(rows, fence);
      if (conflict) return conflict;
      const project = rows.projects.find((candidate) => candidate.id === fence.projectId) as LibraryProject;
      const next = { ...project, sync: nextSync };
      const authority: ProjectSyncConsentV1 = {
        id: port.consentKey(fence.projectId) as ['project-sync-consent-v1', string],
        version: 'project-sync-consent-v1', projectIncarnation: fence.projectIncarnation,
        boundUserId: fence.boundUserId, consentEpoch: crypto.randomUUID(), enabled: false,
      };
      port.assertProjectStorable(next);
      store.put(authority);
      store.put(next);
      return { status: 'changed', project: next, authority };
    });
  }

  async function commitDisabledMeta(
    fence: ProjectSyncDeleteFenceV2,
    nextSync: LibraryProjectSyncMeta,
  ): Promise<ProjectSyncMutationResultV1> {
    return port.transact((rows, store) => {
      const project = rows.projects.find((candidate) => candidate.id === fence.projectId);
      if (!project) return { status: 'missing' };
      const consent = readProjectSyncConsentV1(rows, fence.projectId);
      const incarnation = port.projectIncarnation(rows, fence.projectId);
      if (!consent) return { status: 'conflict', project, reason: 'malformed-consent' };
      if (consent.enabled || consent.boundUserId !== fence.boundUserId
        || consent.projectIncarnation !== fence.projectIncarnation
        || consent.consentEpoch !== fence.consentEpoch || incarnation !== fence.projectIncarnation) {
        return { status: 'conflict', project, reason: consent.boundUserId !== fence.boundUserId
          ? 'account-mismatch' : 'disabled' };
      }
      if (project.updatedAt !== fence.projectUpdatedAt) return { status: 'conflict', project, reason: 'project-changed' };
      if (!sameProjectSyncMetaV1(project.sync, fence.expectedSync)) {
        return { status: 'conflict', project, reason: 'sync-changed' };
      }
      const next = { ...project, sync: nextSync };
      port.assertProjectStorable(next);
      if (sameProjectSyncMetaV1(project.sync, nextSync)) return { status: 'no-op', project, authority: consent };
      store.put(next);
      return { status: 'changed', project: next, authority: consent };
    });
  }

  async function commitMeta(
    fence: ProjectSyncFenceV1,
    nextSync: LibraryProjectSyncMeta,
  ): Promise<ProjectSyncMutationResultV1> {
    return port.transact((rows, store) => {
      const conflict = conflictForFenceV1(rows, fence);
      if (conflict) return conflict;
      const project = rows.projects.find((candidate) => candidate.id === fence.projectId) as LibraryProject;
      const authority = readProjectSyncConsentV1(rows, fence.projectId) as ProjectSyncConsentV1;
      const next = { ...project, sync: nextSync };
      port.assertProjectStorable(next);
      if (sameProjectSyncMetaV1(project.sync, nextSync)) return { status: 'no-op', project, authority };
      store.put(next);
      return { status: 'changed', project: next, authority };
    });
  }

  async function clearConsents(accountId?: string): Promise<{
    readonly complete: boolean;
    readonly changedProjects: readonly LibraryProject[];
  }> {
    return port.transact((rows, store) => {
      const retained = new Map<string, ProjectSyncConsentV1>();
      for (const value of rows.values) {
        if (!isRecord(value) || !isProjectSyncConsentKeyV1(value.id)) continue;
        const key = value.id as ['project-sync-consent-v1', string];
        const projectId = key[1];
        const consent = parseProjectSyncConsentV1(value, projectId);
        if (!consent || accountId === undefined || consent.boundUserId === accountId) store.delete(key);
        else retained.set(projectId, consent);
      }
      const operations = new Map<string, ProjectSyncOperationV2>();
      for (const value of rows.values) {
        if (!isRecord(value) || !isProjectSyncOperationKeyV2(value.id)) continue;
        const key = value.id as ['project-sync-operation-v2', string];
        const operation = parseProjectSyncOperationV2(value, key[1]);
        if (operation) operations.set(key[1], operation);
        if (!operation || accountId === undefined || operation.boundUserId === accountId) store.delete(key);
      }
      for (const value of rows.values) {
        if (!isRecord(value) || !Array.isArray(value.id) || value.id[0] !== 'project-sync-write-replay-v2') continue;
        const key = value.id as ['project-sync-write-replay-v2', string];
        const replay = parseProjectSyncWriteReplayV2(value, key[1]);
        const operation = operations.get(key[1]);
        if (!replay || !operation || operation.kind !== 'write'
          || operation.operationId !== replay.operationId || operation.boundUserId !== replay.boundUserId
          || accountId === undefined || replay.boundUserId === accountId) store.delete(key);
      }
      const changedProjects: LibraryProject[] = [];
      for (const project of rows.projects) {
        const consent = retained.get(project.id);
        const incarnation = port.projectIncarnation(rows, project.id);
        if (consent?.enabled && consent.projectIncarnation === incarnation) continue;
        if (!project.sync) continue;
        const next: LibraryProject = { ...project, sync: {
          enabled: false, syncedAt: null, remoteRev: null, lastError: null, replacedRemoteAt: null,
        } };
        store.put(next);
        changedProjects.push(next);
      }
      return { complete: true, changedProjects };
    });
  }

  function admitAdoption(rows: ProjectSyncRows, fence: ProjectSyncFenceV1):
    | ProjectSyncMutationResultV1
    | { readonly project: LibraryProject; readonly authority: ProjectSyncConsentV1 } {
    const conflict = conflictForFenceV1(rows, fence);
    if (conflict) return conflict;
    return {
      project: rows.projects.find((candidate) => candidate.id === fence.projectId) as LibraryProject,
      authority: readProjectSyncConsentV1(rows, fence.projectId) as ProjectSyncConsentV1,
    };
  }

  return {
    readAuthority,
    readDeleteFence,
    loadAuthorities,
    beginConsent,
    reserveOperation,
    clearOperation,
    readWriteReplay,
    readOperation,
    disableConsent,
    commitDisabledMeta,
    commitMeta,
    clearConsents,
    admitAdoption,
  };
}
