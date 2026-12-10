import { useSyncExternalStore } from 'react';

/**
 * The on-device object selector's first-use download, as the composer shows it: bytes so far and a Cancel. Null while
 * nothing is downloading (a cached model reports no progress here). Cancel stops the download and the mark falls
 * back to the quick pick at once.
 */
export interface AskAreaSelectorDownload {
  readonly loaded: number;
  readonly total: number;
  readonly cancel: () => void;
}

let current: AskAreaSelectorDownload | null = null;
let owner: object | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of [...listeners]) listener(); };

/** Reports progress for the download `token` started; loaded equal to total before any byte means "already cached". */
export function noteAskAreaSelectorProgress(token: object, progress: { loaded: number; total: number }, cancel: () => void): void {
  if (owner !== token && (owner !== null || progress.loaded >= progress.total)) return;
  owner = token;
  current = { loaded: Math.min(progress.loaded, progress.total), total: progress.total, cancel };
  notify();
}

/** The download `token` started is over (done, failed or cancelled). */
export function endAskAreaSelectorDownload(token: object): void {
  if (owner !== token) return;
  owner = null;
  current = null;
  notify();
}

export function readAskAreaSelectorDownload(): AskAreaSelectorDownload | null { return current; }

/** Calls `listener` when a download starts, moves or ends; the editor's status bar mirrors it. */
export function subscribeAskAreaSelectorDownload(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAskAreaSelectorDownload(): AskAreaSelectorDownload | null {
  return useSyncExternalStore(subscribeAskAreaSelectorDownload, readAskAreaSelectorDownload, () => null);
}
