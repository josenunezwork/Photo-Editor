import type { Compositor } from '@/engine/Compositor';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import type { Document } from '@/model/Document';
import type { CommandSpillController, HistoryState } from '@/state/history';
import { DOCUMENT_PAGING_COPY } from './documentPagingCopy';

/** What all open photos together may keep in memory only because it could not be written; past it, leaving a photo refuses. */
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

const RGBA8_INTERNAL_FORMAT = 0x8058;
interface HeldHistory { readonly steps: Set<CommandSpillController>; readonly copies: Set<string> }
/** Per photo, what is in memory only because it could not be written. Sizes are read when counted, so freed memory never counts. */
const held = new WeakMap<Compositor, Map<string, HeldHistory>>();

function heldBy(renderer: Compositor, documentId: string): HeldHistory {
  const photos = held.get(renderer) ?? new Map<string, HeldHistory>();
  held.set(renderer, photos);
  const photo = photos.get(documentId) ?? { steps: new Set(), copies: new Set() };
  photos.set(documentId, photo);
  return photo;
}

/** For a photo that is closing, or whose copies are about to be written again. */
export function forgetHeldHistory(renderer: Compositor, documentId: string): void {
  held.get(renderer)?.delete(documentId);
}

export function historyCopyHeld(renderer: Compositor, documentId: string, resourceId: string): void {
  heldBy(renderer, documentId).copies.add(resourceId);
}

export function historyCopyWritten(renderer: Compositor, documentId: string, resourceId: string): void {
  held.get(renderer)?.get(documentId)?.copies.delete(resourceId);
}

function copyBytes(renderer: Compositor, resourceId: string): number {
  if (renderer.resources.isLayerResourcePaged(resourceId)) return 0;
  const texture = renderer.resources.getTexture(resourceId);
  if (!texture) return 0;
  const mask = renderer.resources.getMask(resourceId);
  return texture.width * texture.height * (texture.internalFormat === RGBA8_INTERNAL_FORMAT ? 4 : 8) + (mask ? mask.width * mask.height * 4 : 0);
}

/** One count for tile steps and whole copies, over every open photo. */
export function heldHistoryFits(renderer: Compositor): boolean {
  let bytes = 0;
  for (const { steps, copies } of held.get(renderer)?.values() ?? []) {
    for (const step of steps) bytes += step.residentMemoryBytes();
    for (const id of copies) bytes += copyBytes(renderer, id);
  }
  return bytes <= UNWRITTEN_HISTORY_LIMIT_BYTES;
}

/** Tries once more to write what the photos in the background hold; a write that works now gives its memory back. */
export async function retryHeldHistory(renderer: Compositor, leavingId: string): Promise<void> {
  for (const [documentId, { steps, copies }] of [...held.get(renderer) ?? []]) {
    if (documentId === leavingId) continue;
    for (const step of [...steps]) if (await step.beginSpill().catch(() => false)) steps.delete(step);
    for (const id of [...copies]) {
      if (await renderer.resources.pageLayerResource(id, () => true, renderer.getSourceRevision(id)).catch(() => false)) copies.delete(id);
    }
  }
}

/** Writes out every History step it can and counts the rest as held. */
export async function spillHistorySteps(renderer: Compositor, documentId: string, history: HistoryState): Promise<void> {
  for (const { spill } of [...history.undoStack, ...history.redoStack]) {
    if (!spill || spill.needsHydration()) continue;
    if (!(await spill.beginSpill().catch(() => false))) heldBy(renderer, documentId).steps.add(spill);
  }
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
