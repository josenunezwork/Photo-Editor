import { useSyncExternalStore } from 'react';

/**
 * The on-device object selector's first-use download, as the composer shows it: bytes so far and a Cancel. Null while
 * nothing is downloading (a cached model reports no progress here). Cancel stops the download and the mark falls
 * back to the quick pick at once.
 */
export interface AskAreaSelectorDownload {
  readonly loaded: number;
  readonly total: number;
  /** Bytes are coming over the net. Before the first and after the last one, the selector is being made ready. */
  readonly arriving: boolean;
  readonly cancel: () => void;
}

/** A selector that is on this device already starts without a word, unless it takes longer than this. */
const SLOW_START_MS = 1_000;

let current: AskAreaSelectorDownload | null = null;
let owner: object | null = null;
let start: { readonly token: object; readonly timer: ReturnType<typeof setTimeout> } | null = null;
let startIsSlow = false;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of [...listeners]) listener(); };

/**
 * Reports progress for the download `token` started; loaded equal to total before any byte means "already cached".
 * `arriving` is false for the press on Download itself, when nothing has come yet and the files may turn out to be here.
 */
export function noteAskAreaSelectorProgress(
  token: object, progress: { loaded: number; total: number; arriving?: boolean }, cancel: () => void,
): void {
  const { loaded, total, arriving = loaded < total } = progress;
  if (owner !== token) {
    if (owner !== null) return;
    if (loaded >= total) {
      start ??= { token, timer: setTimeout(() => { startIsSlow = true; notify(); }, SLOW_START_MS) };
      return;
    }
  }
  owner = token;
  current = { loaded: Math.min(loaded, total), total, arriving, cancel };
  notify();
}

/** The download or the start of `token` is over (done, failed or cancelled). */
export function endAskAreaSelectorDownload(token: object): void {
  if (start?.token === token) {
    clearTimeout(start.timer);
    start = null;
    startIsSlow = false;
    notify();
  }
  if (owner !== token) return;
  owner = null;
  current = null;
  notify();
}

export function readAskAreaSelectorDownload(): AskAreaSelectorDownload | null { return current; }

/** A selector from this device has been starting for more than a second; the next mark waits for it. */
export const askAreaSelectorStartsSlowly = (): boolean => startIsSlow;

/** Calls `listener` when a download starts, moves or ends; the editor's status bar mirrors it. */
export function subscribeAskAreaSelectorDownload(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAskAreaSelectorDownload(): AskAreaSelectorDownload | null {
  return useSyncExternalStore(subscribeAskAreaSelectorDownload, readAskAreaSelectorDownload, () => null);
}
