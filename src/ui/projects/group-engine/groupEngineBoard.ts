import { useSyncExternalStore } from 'react';
import type { GroupEngineBoardView } from '@/lib/automation/project/groupEngine';

/**
 * The slot between Ask's group run and the project page: Ask publishes where its group stands, the page reads it.
 * It lives with the project screens so the page never loads Ask's code to draw one line. It carries no way to
 * approve or send: `onOpenFirst` only opens a result that is already back, and `onStop` only stops the run, through
 * the card's own Stop path, so the page keeps a Stop in reach while Ask's column is not on screen.
 */
export type GroupEngineBoardPublication = GroupEngineBoardView & {
  readonly onOpenFirst?: () => void;
  readonly onStop?: (cause: 'person' | 'not-right') => void;
};

let published: GroupEngineBoardPublication | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const snapshot = (): GroupEngineBoardPublication | null => published;

/** Ask publishes its live group here, and null once it has none. */
export function publishGroupEngineBoard(value: GroupEngineBoardPublication | null): void {
  if (published === value) return;
  published = value;
  for (const listener of [...listeners]) listener();
}

/** The live group of this project and run, or null: a publication for another project or run is never returned. */
export function useGroupEngineBoard(projectId: string, jobId: string | null): GroupEngineBoardPublication | null {
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  return value !== null && jobId !== null && value.projectId === projectId && value.jobId === jobId ? value : null;
}
