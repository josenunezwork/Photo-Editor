// The page's view of the on-device object model's first-use download. The model worker reports bytes as they arrive
// (only when the model is not already cached on this device); screens read the latest report to say what the wait is.
//
// No DOM, React or worker imports, so a screen can subscribe without loading the model worker.

/** Bytes received so far out of the model's full size. */
export interface ObjectModelDownload {
  readonly loaded: number;
  readonly total: number;
}

/** What the model worker posts to the page: progress while downloading, `null` once the download is over (or failed). */
export interface ObjectModelDownloadMessage {
  readonly kind: 'model-download';
  readonly progress: ObjectModelDownload | null;
}

let current = null as ObjectModelDownload | null;
const listeners = new Set<() => void>();

export function isObjectModelDownloadMessage(value: unknown): value is ObjectModelDownloadMessage {
  if (!value || typeof value !== 'object' || (value as { kind?: unknown }).kind !== 'model-download') return false;
  const progress = (value as { progress?: unknown }).progress;
  if (progress === null) return true;
  if (!progress || typeof progress !== 'object') return false;
  const { loaded, total } = progress as { loaded?: unknown; total?: unknown };
  return typeof loaded === 'number' && typeof total === 'number' && Number.isFinite(loaded) && Number.isFinite(total)
    && total > 0 && loaded >= 0;
}

export function reportObjectModelDownload(progress: ObjectModelDownload | null): void {
  if (current === progress) return;
  current = progress ? { loaded: Math.min(progress.loaded, progress.total), total: progress.total } : null;
  for (const listener of [...listeners]) listener();
}

/** The download in progress, or `null` when none is (including when the model was already cached). */
export function currentObjectModelDownload(): ObjectModelDownload | null {
  return current;
}

export function subscribeObjectModelDownload(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
