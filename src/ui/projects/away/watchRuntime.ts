// The watch runtime: keeps watched folders writing kept results while the Watch Folder popover is
// closed, and reads each project's watched folder for the page. It subscribes to the library once and
// asks every switched-on folder to collect what was kept. It never starts, resumes or stops a folder:
// only a person's click in the project page does that (docs/adr/0268-draft-a-watched-hot-folder-on-desktop.md).
// With the project page panel it is one of the two modules allowed to import the hot folder.

import { useSyncExternalStore } from 'react';
import { runningHotFolder, runningHotFolders, subscribeHotFolders } from '@/lib/automation/project/hotFolder/hotFolder';
import { useLibraryStore } from '@/state/libraryStore';

export interface WatchedFolderView {
  /** The folder grant, for the person's tick and for Show in Finder. */
  readonly grantId: string;
  /** The watched folder's display name. */
  readonly name: string;
  /** The output subfolder's name. */
  readonly output: string;
  readonly state: 'watching' | 'paused';
  /** Photos added whose Look has not started. */
  readonly waiting: number;
  /** Changed files waiting for the person's answer. */
  readonly asking: number;
  /** Project photos a Keep would save into the output folder. */
  readonly willSave: ReadonlySet<string>;
}

let stopLibrary = null as (() => void) | null;

/** Starts writing kept results for every switched-on folder on each library change. Safe to call again. */
export function startWatchRuntime(): void {
  if (stopLibrary) return;
  stopLibrary = useLibraryStore.subscribe(() => {
    for (const folder of runningHotFolders()) void folder.collectKept();
  });
}

/** Tests only: drops the library subscription. */
export function stopWatchRuntimeForTests(): void {
  stopLibrary?.();
  stopLibrary = null;
}

// One stable object per project while nothing it shows changes, as useSyncExternalStore needs.
const views = new Map<string, { readonly key: string; readonly view: WatchedFolderView }>();

export function watchedFolder(projectId: string): WatchedFolderView | null {
  const folder = runningHotFolder(projectId);
  const status = folder?.status();
  if (!folder || !status || status.kind === 'off') { views.delete(projectId); return null; }
  const willSave = folder.pendingKeptIds();
  const key = JSON.stringify([folder.config.grantId, folder.config.grantName, folder.config.outputSubfolder, status.kind, status.waiting, status.asking, [...willSave].sort()]);
  const cached = views.get(projectId);
  if (cached?.key === key) return cached.view;
  const view: WatchedFolderView = {
    grantId: folder.config.grantId,
    name: folder.config.grantName,
    output: folder.config.outputSubfolder,
    state: status.kind,
    waiting: status.waiting,
    asking: status.asking,
    willSave,
  };
  views.set(projectId, { key, view });
  return view;
}

export function subscribeWatchedFolders(listener: () => void): () => void {
  return subscribeHotFolders(listener);
}

/**
 * Runs a move that changes these photos without a Keep (undoing a Replace) with the watched folder's writes for them
 * held, so it never writes a photo the person did not keep. Without a watched folder it just runs.
 */
export function holdWatchedPhotosWhile<T>(projectId: string, documentIds: readonly string[], run: () => Promise<T>): Promise<T> {
  const folder = runningHotFolder(projectId);
  return folder ? folder.holdWhile(documentIds, run) : run();
}

/** Looks at the project's watched folder again, for example after its look was allowed to start. */
export function recheckWatchedFolder(projectId: string): void {
  runningHotFolder(projectId)?.recheck();
}

export function useWatchedFolder(projectId: string): WatchedFolderView | null {
  return useSyncExternalStore(subscribeWatchedFolders, () => watchedFolder(projectId), () => null);
}
