import { FULL_RESOLUTION_COPY } from './fullResolutionCopy';

interface PendingImage {
  ready: Promise<void>;
  error: Error | null;
  pending: boolean;
}
const images = new Map<string, PendingImage>();

/** A failed full decode stays blocked: the visible preview is never an editable original. */
export function registerPendingFullResolutionUpgrade(documentId: string, pending: Promise<void>): void {
  const entry: PendingImage = { ready: Promise.resolve(), error: null, pending: true };
  entry.ready = pending.then(() => {
    entry.pending = false;
    if (images.get(documentId) === entry) images.delete(documentId);
  }, () => {
    entry.pending = false;
    entry.error = new Error(FULL_RESOLUTION_COPY.failed);
  });
  images.set(documentId, entry);
}

export function fullResolutionBlockReason(documentId: string | undefined): string | null {
  const entry = documentId ? images.get(documentId) : undefined;
  return entry?.error?.message ?? (entry?.pending ? FULL_RESOLUTION_COPY.pending : null);
}

export function assertFullResolutionReady(documentId: string | undefined): void {
  const reason = fullResolutionBlockReason(documentId);
  if (reason) throw new Error(reason);
}

export async function awaitPendingFullResolutionUpgrade(documentId: string): Promise<void> {
  await images.get(documentId)?.ready;
  assertFullResolutionReady(documentId);
}

export function forgetFullResolutionUpgrade(documentId: string): void {
  images.delete(documentId);
}
