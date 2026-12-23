import { useSyncExternalStore } from 'react';

/**
 * Whether the person's last choice reached the project record, from which the page offers to remember choices. In
 * memory, for this tab. The page's own hooks import this file statically, so it stays out of `decide/`, which loads
 * with the first look.
 */
interface ProjectKey { readonly id: string; readonly createdAt: number }

const keyOf = ({ id, createdAt }: ProjectKey) => JSON.stringify([id, createdAt]);
const failed = new Set<string>();
const listeners = new Set<(key: string) => void>();

function listen(listener: (key: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function announceChoices(project: ProjectKey, saved: boolean): void {
  const key = keyOf(project);
  if (saved) failed.delete(key);
  else failed.add(key);
  for (const listener of [...listeners]) listener(key);
}

/** Reports that choices of this project were written to its record, or that a write failed part way. */
export function subscribeChoices(project: ProjectKey, listener: () => void): () => void {
  const own = keyOf(project);
  return listen(key => { if (key === own) listener(); });
}

/** Whether the last write failed, so the record still says what it did before the person's last choice. */
export function useChoicesFailed(project: ProjectKey): boolean {
  return useSyncExternalStore(listen, () => failed.has(keyOf(project)));
}
