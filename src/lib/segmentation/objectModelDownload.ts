// The page's view of the on-device object model's first-use download. The model worker reports bytes as they arrive
// (only when the model is not already cached on this device); screens read the latest report to say what the wait is.
//
// No DOM, React or worker imports, so a screen can subscribe without loading the model worker.

/** Bytes received so far out of the model's full size. */
export interface ObjectModelDownload {
  readonly loaded: number;
  readonly total: number;
}

export type ObjectModelDownloadOutcome = 'ready' | 'failed';

/** Monotonic settlement from the latest finished or failed download attempt, including pre-first-byte failures. */
export interface ObjectModelDownloadSettlement {
  readonly seq: number;
  readonly outcome: ObjectModelDownloadOutcome;
}

/** What the model worker posts to the page: progress while downloading, `null` once the download is over (or failed). */
export interface ObjectModelDownloadMessage {
  readonly kind: 'model-download';
  readonly progress: ObjectModelDownload | null;
  readonly outcome?: ObjectModelDownloadOutcome;
}

let current = null as ObjectModelDownload | null;
let settlementSeq = 0;
let settlement = null as ObjectModelDownloadSettlement | null;
const listeners = new Set<() => void>();
const settlementListeners = new Set<() => void>();

export function isObjectModelDownloadMessage(value: unknown): value is ObjectModelDownloadMessage {
  if (!value || typeof value !== 'object' || (value as { kind?: unknown }).kind !== 'model-download') return false;
  const { progress, outcome } = value as { progress?: unknown; outcome?: unknown };
  if (outcome !== undefined && outcome !== 'ready' && outcome !== 'failed') return false;
  if (progress === null) return true;
  if (outcome !== undefined || !progress || typeof progress !== 'object') return false;
  const { loaded, total } = progress as { loaded?: unknown; total?: unknown };
  return typeof loaded === 'number' && typeof total === 'number' && Number.isFinite(loaded) && Number.isFinite(total)
    && total > 0 && loaded >= 0;
}

export function reportObjectModelDownload(progress: ObjectModelDownload | null, outcome?: ObjectModelDownloadOutcome): void {
  const next = progress ? { loaded: Math.min(progress.loaded, progress.total), total: progress.total } : null;
  const progressChanged = current !== next;
  current = next;
  const settled = progress === null && outcome !== undefined;
  if (settled) settlement = { seq: ++settlementSeq, outcome };
  if (progressChanged) for (const listener of [...listeners]) listener();
  if (settled) for (const listener of [...settlementListeners]) listener();
}

/** The download in progress, or `null` when none is (including when the model was already cached). */
export function currentObjectModelDownload(): ObjectModelDownload | null {
  return current;
}

export function subscribeObjectModelDownload(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function currentObjectModelDownloadSettlement(): ObjectModelDownloadSettlement | null {
  return settlement;
}

export function subscribeObjectModelDownloadSettlement(listener: () => void): () => void {
  settlementListeners.add(listener);
  return () => { settlementListeners.delete(listener); };
}
