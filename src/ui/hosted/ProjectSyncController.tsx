import { useEffect } from 'react';

import { asSyncClient, createProjectSyncApi } from '@/lib/hosted/projectSync';
import { createSyncEngine, type ProjectSyncEngine } from '@/lib/hosted/syncEngine';
import {
  deleteProjectDocumentSnapshot,
  loadProjectDocumentSnapshot,
  saveProjectDocumentSnapshotDetailed,
} from '@/lib/library/projectDocuments';
import { snapshotToSyncArchive, syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { registerProjectSyncBackend, useLibraryStore } from '@/state/libraryStore';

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
  userId,
}: {
  getSyncClient: () => unknown;
  userId: string;
}): null {
  useEffect(() => {
    let engine: ProjectSyncEngine;
    try {
      const client = asSyncClient(getSyncClient());
      const api = createProjectSyncApi(client, userId);
      engine = createSyncEngine({
        api,
        store: {
          getProjects: () => useLibraryStore.getState().projects,
          getRemoteProjects: () => useLibraryStore.getState().remoteProjects,
          applyRemoteProjectMetadata: (project) => useLibraryStore.getState().applyRemoteProjectMetadata(project),
          materializeRemotePendingDocument: (projectId, documentId, saved) => (
            useLibraryStore.getState().materializeRemotePendingDocument(projectId, documentId, saved)
          ),
          updateProjectSyncMeta: (projectId, sync) => useLibraryStore.getState().updateProjectSyncMeta(projectId, sync),
          setRemoteProjects: (list) => useLibraryStore.getState().setRemoteProjects(list),
          setSyncBusy: (projectId, label) => useLibraryStore.getState().setSyncBusy(projectId, label),
        },
        codec: { snapshotToSyncArchive, syncArchiveToSnapshot },
        snapshots: {
          loadProjectDocumentSnapshot,
          saveProjectDocumentSnapshotDetailed,
          deleteProjectDocumentSnapshot,
        },
        now: Date.now,
      });
    } catch {
      // The Supabase client was not structurally usable; nothing to wire up.
      return undefined;
    }

    registerProjectSyncBackend(engine);
    engine.watchStore((listener) => useLibraryStore.subscribe(
      (state, previous) => listener(state.projects, previous.projects),
    ));
    void engine.refresh().catch(() => undefined);

    return () => {
      engine.dispose();
      registerProjectSyncBackend(null);
      const state = useLibraryStore.getState();
      state.setRemoteProjects([]);
      for (const projectId of Object.keys(state.syncBusy)) {
        state.setSyncBusy(projectId, null);
      }
    };
  }, [getSyncClient, userId]);

  return null;
}
