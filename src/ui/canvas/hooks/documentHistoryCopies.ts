import type { Compositor } from '@/engine/Compositor';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import type { Document } from '@/model/Document';
import type { HistoryState } from '@/state/history';
import { DOCUMENT_PAGING_COPY } from './documentPagingCopy';

/** History that could not be written out and may stay in memory instead of refusing to leave the photo. */
export const UNWRITTEN_HISTORY_LIMIT_BYTES = 128 * 1024 * 1024;

/**
 * True when only a copy kept for Undo or Redo failed, so the photo itself can still open, save or be set aside.
 * The copy is never deleted: it stays where it is and the next visit tries again. Full storage and a lost graphics
 * context are not about one copy, so they still refuse.
 */
export function historyCopyMayWait(renderer: Compositor, document: Document, resourceId: string, error: unknown): boolean {
  return !document.layers.some((layer) => layer.id === resourceId)
    && !isQuotaExceededError(error)
    && !renderer.isContextLost?.();
}

/** Writes out every History step it can. Resolves false when what is left would hold too much memory. */
export async function spillHistorySteps(history: HistoryState): Promise<boolean> {
  let kept = 0;
  for (const { spill } of [...history.undoStack, ...history.redoStack]) {
    if (!spill || spill.needsHydration()) continue;
    if (!(await spill.beginSpill().catch(() => false))) kept += spill.residentMemoryBytes();
  }
  return kept <= UNWRITTEN_HISTORY_LIMIT_BYTES;
}

const told = new WeakMap<Compositor, Set<string>>();

/** The sentence for copies that did not load, or null when there are none the person has not heard about. */
export function historyCopiesNotice(renderer: Compositor, unloaded: readonly string[]): string | null {
  const known = told.get(renderer) ?? new Set<string>();
  const fresh = unloaded.filter((id) => !known.has(id));
  for (const id of fresh) known.add(id);
  told.set(renderer, known);
  return fresh.length > 0 ? DOCUMENT_PAGING_COPY.historyNotLoaded : null;
}

/** A copy that loaded after all may be reported again if it fails later. */
export function historyCopyLoaded(renderer: Compositor, resourceId: string): void {
  told.get(renderer)?.delete(resourceId);
}
