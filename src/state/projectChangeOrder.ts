import { useMemo } from 'react';
import { create } from 'zustand';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';

const MAX_CHANGES_PER_PROJECT = 100;
/** Photo values held across all projects, about 9 MB: 20 changes of a whole 5,000-photo project. */
const MAX_PHOTO_VALUES = 100_000;

/**
 * Every saved change to a photo's rating, flag, name, product details or grouping, newest first, for all projects.
 * Whoever writes one of those fields records it here once the write has landed, even when its page is gone by then:
 * a write that skips this makes Cmd+Z take back an older change instead. Kept in memory for this tab.
 */
const useOrder = create<readonly ProjectChange[]>(() => []);

export function recordProjectChange(change: ProjectChange | null | undefined): void {
  if (!change) return;
  const { projectId, createdAt } = change;
  useOrder.setState(order => {
    let inProject = 1, values = change.changes.length;
    // `values` only grows, so what goes over a limit is always the oldest end and the order stays unbroken.
    return [change, ...order.filter(entry => {
      if (entry.projectId === projectId && (entry.createdAt !== createdAt || ++inProject > MAX_CHANGES_PER_PROJECT)) return false;
      values += entry.changes.length;
      return values <= MAX_PHOTO_VALUES;
    })];
  }, true);
}

export function retireProjectChange(change: ProjectChange): void {
  useOrder.setState(order => order.filter(entry => entry !== change), true);
}

/** Whether a change can still be taken back: false once it was undone. */
export function projectChangeHeld(change: ProjectChange): boolean {
  return useOrder.getState().includes(change);
}

/** The change Undo takes back next. */
export function newestProjectChange(projectId: string, createdAt: number): ProjectChange | null {
  return useOrder.getState().find(change => change.projectId === projectId && change.createdAt === createdAt) ?? null;
}

/** A project's changes, newest first. Every Undo control is offered only for the first one. */
export function useProjectChanges(projectId: string): readonly ProjectChange[] {
  const order = useOrder();
  return useMemo(() => order.filter(change => change.projectId === projectId), [order, projectId]);
}
