import { useSyncExternalStore } from 'react';

import type { Selection } from '@/model/Selection';

import { SHORTCUTS, shortcutGlyphLabel } from './shortcutLabels';

/**
 * View > Selection Edges: the outline of one selection put out of sight while the selection stays in force. It is kept
 * per selection object, so whatever makes another selection shows its outline again without having to say so.
 */
const hidden = new WeakSet<Selection>();
const listeners = new Set<() => void>();
let version = 0;

export const selectionEdgesHidden = (selection: Selection | null | undefined): boolean => Boolean(selection && hidden.has(selection));

const HIDDEN_NOTICE = `Selection outline hidden, still in force. ${shortcutGlyphLabel(SHORTCUTS.selectionEdges)} shows it.`;

export function toggleSelectionEdges(selection: Selection, say?: (message: string, tone: 'info') => void): void {
  if (!hidden.delete(selection)) {
    hidden.add(selection);
    say?.(HIDDEN_NOTICE, 'info');
  }
  version += 1;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useSelectionEdgesHidden(selection: Selection | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => selectionEdgesHidden(selection));
}

/** Changes with every toggle, for the canvas painter, which reads `selectionEdgesHidden` as it draws. */
export function useSelectionEdgesVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}
