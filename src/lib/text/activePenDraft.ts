import { useSyncExternalStore } from 'react';

import type { VectorPath } from '@/model/VectorContent';

/** The path being drawn with the Pen, from its second point on: the options row offers to put text on it before it is finished. */
export interface ActivePenDraft {
  readonly key: object;
  readonly closed: boolean;
  /** The path in pixels of the photo, or null once it is gone. */
  readonly read: () => VectorPath | null;
  /** Takes the unfinished path off the photo. */
  readonly clear: () => void;
}

let current: ActivePenDraft | null = null;
const listeners = new Set<() => void>();

export function publishActivePenDraft(next: ActivePenDraft | null): void {
  if (current === next || (current && next && current.key === next.key && current.closed === next.closed)) return;
  current = next;
  for (const listener of [...listeners]) listener();
}

const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useActivePenDraft(): ActivePenDraft | null {
  return useSyncExternalStore(listen, () => current, () => null);
}
