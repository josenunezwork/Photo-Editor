import { useEffect } from 'react';

import { startBackupAutoRetry, type BackupAutoRetry } from '@/lib/hosted/backupAutoRetry';
import { asSyncClient, createProjectSyncApi } from '@/lib/hosted/projectSync';
import { createSyncEngine, type ProjectSyncEngine } from '@/lib/hosted/syncEngine';
import { isNoConnectionSyncError } from '@/lib/library/cloudBackupFailure';
import {
  adoptRemoteProjectIfCurrentV1,
  beginProjectSyncConsentV1,
  commitProjectSyncMetaIfCurrentV1,
  commitDisabledProjectSyncMetaIfCurrentV2,
  disableProjectSyncConsentV1,
  installRemoteProjectLocalOnlyV1,
  loadProjectSyncAuthoritiesForAccountV1,
  readProjectIncarnationV1,
  readProjectSyncDeleteFenceV2,
  readProjectSyncOperationV2,
  readProjectSyncWriteReplayV2,
  readProjectSyncAuthorityV1,
  reserveProjectSyncOperationV2,
  clearProjectSyncOperationV2,
} from '@/lib/library/libraryDb';
import {
  deleteProjectDocumentSnapshot,
  loadProjectDocumentSnapshot,
  saveProjectDocumentSnapshotDetailed,
} from '@/lib/library/projectDocuments';
import { MAX_SYNC_OBJECT_BYTES, snapshotToSyncArchive, syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import {
  registerProjectSyncBackend,
  registerProjectSyncBootstrap,
  projectSyncAuthorityProjection,
  useLibraryStore,
} from '@/state/libraryStore';

/**
 * Wires the Cloud-backup {@link ProjectSyncEngine} to the library store for the
 * lifetime of an active hosted grant. Mounted only from
 * {@link import('./HostedAccessGateImpl')} (already inside the lazy hosted chunk)
 * whenever a signed-in user holds a grant and the Supabase client is available,
 * so standalone/offline builds — where this component never renders — pull none
 * of the sync engine, codec, or transport code into the eager bundle.
 *
 * On mount it builds the engine from real collaborators (the injected supabase
 * client narrowed via {@link asSyncClient}, the library store slice, the archive
 * codec, and the durable tile-snapshot helpers), registers it behind the store
 * seam, subscribes to project mutations for debounced pushes, and pulls the
 * remote list once. On sign-out / unmount it unregisters the backend, disposes
 * pending debouncers, clears the remote-only cache, and drops any busy labels.
 *
 * Renders nothing — it is a pure lifecycle bridge.
 */
export default function ProjectSyncController({
  getSyncClient,
  isAuthorityCurrent,
  leaseId,
  sessionGeneration,
  userId,
}: {
  getSyncClient: () => unknown;
  isAuthorityCurrent: (binding: {
    userId: string;
    sessionGeneration: number;
    leaseId: string;
  }) => boolean;
  leaseId: string;
  sessionGeneration: number;
  userId: string;
}): null {
  useEffect(() => {
    let activeEngine: ProjectSyncEngine | null = null;
    // Lives exactly as long as `activeEngine`: started once an engine is registered, stopped wherever it is disposed.
    let autoRetry: BackupAutoRetry | null = null;
    const stopAutoRetry = () => {
      autoRetry?.stop();
      autoRetry = null;
    };
    let cancelled = false;
    let attemptGeneration = 0;
    const binding = { userId, sessionGeneration, leaseId };
    const current = () => !cancelled && isAuthorityCurrent(binding);
    const startAutoRetry = (engine: ProjectSyncEngine) => startBackupAutoRetry({
      listStopped: () => {
        const state = useLibraryStore.getState();
        return state.projects.flatMap((project) => (
          projectSyncAuthorityProjection(state, project.id, userId) === 'enabled'
            && isNoConnectionSyncError(project.sync?.lastError)
            ? [project.id] : []
        ));
      },
      retry: (projectId) => (current() && activeEngine === engine ? engine.backupNow(projectId) : Promise.resolve()),
      isOnline: () => navigator.onLine,
      watchOnline: (onOnline) => {
        window.addEventListener('online', onOnline);
        return () => window.removeEventListener('online', onOnline);
      },
      setTimer: (run, ms) => window.setTimeout(run, ms),
      clearTimer: (handle) => window.clearTimeout(handle as number),
    });
    const bootstrap = async (attempt: number) => {
      let candidate: ProjectSyncEngine | null = null;
      const attemptIsCurrent = () => current() && attempt === attemptGeneration;
      try {
        if (!attemptIsCurrent()) return;
        const client = asSyncClient(getSyncClient());
        const api = await createProjectSyncApi(client, userId);
        if (!attemptIsCurrent()) return;
        const authorities = await loadProjectSyncAuthoritiesForAccountV1(userId);
        if (!attemptIsCurrent()) return;
        candidate = createSyncEngine({
          accountId: userId,
          api,
          store: {
            getProjects: () => useLibraryStore.getState().projects,
            getRemoteProjects: () => useLibraryStore.getState().remoteProjects,
            readAuthority: (projectId) => readProjectSyncAuthorityV1(userId, projectId),
            beginConsent: (projectId) => beginProjectSyncConsentV1(userId, projectId),
            disableConsent: disableProjectSyncConsentV1,
            commitSyncMeta: commitProjectSyncMetaIfCurrentV1,
            commitDisabledSyncMeta: commitDisabledProjectSyncMetaIfCurrentV2,
            adoptRemote: adoptRemoteProjectIfCurrentV1,
            installRemoteLocalOnly: installRemoteProjectLocalOnlyV1,
            readProjectIncarnation: readProjectIncarnationV1,
            readDisabledDeleteFence: (projectId) => readProjectSyncDeleteFenceV2(userId, projectId),
            readOperation: (projectId) => readProjectSyncOperationV2(userId, projectId),
            readWriteReplay: (projectId) => readProjectSyncWriteReplayV2(userId, projectId),
            reserveOperation: (projectId, kind, fingerprint, fence, writeReplay) => (
              reserveProjectSyncOperationV2(userId, projectId, kind, fingerprint, fence, writeReplay)
            ),
            clearOperation: (projectId, operationId) => (
              clearProjectSyncOperationV2(projectId, userId, operationId)
            ),
            deleteLocalProject: (projectId, expectedIncarnation) => (
              useLibraryStore.getState().deleteProject(projectId, expectedIncarnation)
            ),
            publishAuthority: (authority) => {
              if (authority.status === 'missing') return;
              const state = useLibraryStore.getState();
              state.applySyncProjectPostimage(authority.project);
              state.setProjectSyncAuthority(
                userId,
                authority.project.id,
                authority.status === 'enabled' ? true : authority.reason === 'disabled' ? false : undefined,
              );
            },
            publishMutation: (result) => {
              if (result.status === 'missing') return;
              const state = useLibraryStore.getState();
              state.applySyncProjectPostimage(result.project, result.status === 'changed');
              if (result.status !== 'conflict') {
                state.setProjectSyncAuthority(
                  userId,
                  result.project.id,
                  result.authority ? result.authority.enabled : undefined,
                );
              }
            },
            materializeRemotePendingDocument: (projectId, documentId, saved, expectedIncarnation, onAttached) => (
              useLibraryStore.getState().materializeRemotePendingDocument(
                projectId,
                documentId,
                saved,
                expectedIncarnation,
                onAttached,
              )
            ),
            setRemoteProjects: (list) => useLibraryStore.getState().setRemoteProjects(list),
            setSyncBusy: (projectId, label) => useLibraryStore.getState().setSyncBusy(projectId, label),
          },
          codec: { snapshotToSyncArchive, syncArchiveToSnapshot },
          snapshots: {
            // 16-bit copies over the size of one backup would only be left out again.
            loadProjectDocumentSnapshot: (tileDocumentId) => loadProjectDocumentSnapshot(tileDocumentId, MAX_SYNC_OBJECT_BYTES),
            saveProjectDocumentSnapshotDetailed,
            deleteProjectDocumentSnapshot,
          },
          now: Date.now,
        });
        if (!attemptIsCurrent()) {
          candidate.dispose();
          return;
        }
        stopAutoRetry();
        activeEngine?.dispose();
        activeEngine = candidate;
        registerProjectSyncBackend(candidate);
        useLibraryStore.getState().setSyncAuthorityProjection(
          userId,
          authorities.flatMap((authority) => authority.status === 'enabled' ? [authority.project.id] : []),
          authorities.flatMap((authority) => (
            authority.status === 'local-only' && authority.reason === 'disabled' ? [authority.project.id] : []
          )),
        );
        candidate.watchStore((listener) => useLibraryStore.subscribe(
          (state, previous) => {
            listener(state.projects, previous.projects);
            if (
              state.projects !== previous.projects
              || state.syncAuthorityByProjectId !== previous.syncAuthorityByProjectId
              || state.syncAuthorityReady !== previous.syncAuthorityReady
              || state.syncAuthorityAccountId !== previous.syncAuthorityAccountId
            ) {
              autoRetry?.notifyChanged();
            }
          },
        ));
        if (!attemptIsCurrent()) {
          candidate.dispose();
          if (activeEngine === candidate) activeEngine = null;
          registerProjectSyncBackend(null);
          return;
        }
        autoRetry = startAutoRetry(candidate);
        for (const authority of authorities) {
          if (authority.status === 'enabled') void candidate.backupNow(authority.project.id);
        }
        void candidate.refresh().catch(() => undefined);
      } catch {
        candidate?.dispose();
        const wasRegistered = candidate !== null && activeEngine === candidate;
        if (wasRegistered) {
          activeEngine = null;
          stopAutoRetry();
        }
        if (attemptIsCurrent()) {
          if (wasRegistered) registerProjectSyncBackend(null);
          useLibraryStore.getState().failSyncAuthorityProjection(userId);
        }
      }
    };
    const start = () => {
      if (!current()) return;
      attemptGeneration += 1;
      if (activeEngine) {
        stopAutoRetry();
        activeEngine.dispose();
        activeEngine = null;
        registerProjectSyncBackend(null);
      }
      useLibraryStore.getState().beginSyncAuthorityProjection(userId);
      void bootstrap(attemptGeneration);
    };
    const bootstrapHandle = { accountId: userId, retry: start };
    const unregisterBootstrap = registerProjectSyncBootstrap(bootstrapHandle);
    start();

    return () => {
      cancelled = true;
      stopAutoRetry();
      attemptGeneration += 1;
      unregisterBootstrap();
      activeEngine?.dispose();
      registerProjectSyncBackend(null);
      const state = useLibraryStore.getState();
      state.setRemoteProjects([]);
      state.clearSyncAuthorityProjection();
      for (const projectId of Object.keys(state.syncBusy)) {
        state.setSyncBusy(projectId, null);
      }
    };
  }, [getSyncClient, isAuthorityCurrent, leaseId, sessionGeneration, userId]);

  return null;
}
