import { useSyncExternalStore } from 'react';

/** The question before a small model's one-time download, or how that download is going. */
export interface ModelQuestion {
  readonly model: 'finder' | 'fill' | 'subject' | 'large-fill';
  readonly stage: 'ask' | 'download-failed' | 'offline' | 'downloading';
  readonly progress?: { readonly loaded: number; readonly total: number };
  /** A window that shows a picture of its own: the question lies over that one, not over the open photo. */
  readonly over?: HTMLElement;
  /** Download, or Try Again: the yes is on record. */
  readonly onDownload: () => void;
  /** Not Now, or Cancel on the download: the no is on record. */
  readonly onStop: () => void;
  /** Another question took its place before it was answered. */
  readonly onReplaced?: () => void;
}

let question: ModelQuestion | null = null;
const listeners = new Set<() => void>();

/** The canvas may not reach the record of the answers, so the shell shows the question for it, one at a time. */
export function askForModel(next: ModelQuestion | null): void {
  const before = question;
  question = next;
  if (next !== before) before?.onReplaced?.();
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const useModelQuestion = (): ModelQuestion | null => useSyncExternalStore(subscribe, () => question);

/** Whether one is up, for what makes room for it. */
export const useAsksForModel = (): boolean => useSyncExternalStore(subscribe, () => question !== null);
