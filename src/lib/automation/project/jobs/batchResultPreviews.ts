import { idbRequestResult } from '@/lib/automation/core/idb';
import type { AutomationTransientDocumentLease, CompositeSnapshot } from '@/lib/automation/agent/canvasPort';
import type {
  AutomationRunGuard,
  AutomationRuntime,
  AutomationTransientLeaseObserverV1,
} from '@/lib/automation/recipe/runtime';
import { openExistingDatabase } from '@/lib/platform/indexedDb';

/**
 * Advisory before/after visual previews for completed batch targets, stored in
 * a dedicated session-byproduct IndexedDB database (`gimpshop-batch-result-previews`)
 * so `gimpshop-automation-jobs` remains strictly scalar operational metadata.
 *
 * Every capture and persistence step is total by contract: an unavailable
 * canvas readback or quota error degrades to "preview unavailable" and must
 * never fail a target mutation, export, or ledger settlement.
 */
export const BATCH_RESULT_PREVIEWS_DB_NAME = 'gimpshop-batch-result-previews';
export const BATCH_RESULT_PREVIEWS_DB_VERSION = 1;
export const BATCH_RESULT_PREVIEWS_STORE = 'targetPreviews';
export const MAX_BATCH_RESULT_PREVIEW_RECORDS = 240;
export const MAX_BATCH_RESULT_PREVIEW_TOTAL_BYTES = 64 * 1024 * 1024;
export const BATCH_RESULT_PREVIEW_MAX_EDGE = 1024;

export interface BatchResultPreviewRecord {
  readonly id: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly beforeBlob: Blob | null;
  readonly afterBlob: Blob | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly updatedAt: number;
  readonly byteLength: number;
}

const sessionPreviews = new Map<string, BatchResultPreviewRecord>();
const MAX_SESSION_PREVIEW_ENTRIES = 64;
/** Jobs whose previews were deleted here; a capture still finishing must not write one back. */
const deletedJobs = new Set<string>();

/** True only when the jobs can be read and this one is not among them. */
async function jobIsGone(jobId: string): Promise<boolean> {
  try {
    const db = await openExistingDatabase('gimpshop-automation-jobs');
    if (!db) return false;
    try { return await idbRequestResult(db.transaction('jobs').objectStore('jobs').getKey(jobId), 'The run could not be read.') === undefined; }
    finally { db.close(); }
  } catch { return false; }
}

function previewKey(jobId: string, ordinal: number): string {
  return `${jobId}:${ordinal.toString()}`;
}

function rememberSessionPreview(record: BatchResultPreviewRecord): void {
  sessionPreviews.delete(record.id);
  sessionPreviews.set(record.id, record);
  while (sessionPreviews.size > MAX_SESSION_PREVIEW_ENTRIES) {
    const oldest = sessionPreviews.keys().next().value;
    if (oldest === undefined) break;
    sessionPreviews.delete(oldest);
  }
}

function dataUrlToBlob(dataUrl: string | undefined): Blob | null {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const header = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  const mimeMatch = /^data:(image\/[a-z0-9.+-]+);base64$/iu.exec(header);
  if (!mimeMatch) return null;
  try {
    const binary = globalThis.atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: mimeMatch[1] });
  } catch {
    return null;
  }
}

function snapshotToBlob(snapshot: CompositeSnapshot | null | undefined): Blob | null {
  if (!snapshot) return null;
  const candidate = (snapshot as { blob?: unknown }).blob;
  if (candidate instanceof Blob && candidate.size > 0) return candidate;
  return dataUrlToBlob(snapshot.dataUrl);
}

function openPreviewDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(BATCH_RESULT_PREVIEWS_DB_NAME, BATCH_RESULT_PREVIEWS_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(BATCH_RESULT_PREVIEWS_STORE)) {
          const store = db.createObjectStore(BATCH_RESULT_PREVIEWS_STORE, { keyPath: 'id' });
          store.createIndex('byJobId', 'jobId', { unique: false });
          store.createIndex('byUpdatedAt', 'updatedAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function normalizeStoredPreview(raw: unknown): BatchResultPreviewRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (
    typeof value.id !== 'string'
    || typeof value.jobId !== 'string'
    || typeof value.ordinal !== 'number'
    || !Number.isSafeInteger(value.ordinal)
    || value.ordinal < 0
  ) {
    return null;
  }
  const beforeBlob = value.beforeBlob instanceof Blob && value.beforeBlob.size > 0 ? value.beforeBlob : null;
  const afterBlob = value.afterBlob instanceof Blob && value.afterBlob.size > 0 ? value.afterBlob : null;
  if (!beforeBlob && !afterBlob) return null;
  const width = typeof value.width === 'number' && Number.isSafeInteger(value.width) && value.width > 0 ? value.width : null;
  const height = typeof value.height === 'number' && Number.isSafeInteger(value.height) && value.height > 0 ? value.height : null;
  const updatedAt = typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt) ? value.updatedAt : 0;
  const byteLength = (beforeBlob?.size ?? 0) + (afterBlob?.size ?? 0);
  return Object.freeze({
    id: value.id,
    jobId: value.jobId,
    ordinal: value.ordinal,
    beforeBlob,
    afterBlob,
    width,
    height,
    updatedAt,
    byteLength,
  });
}

export async function saveBatchResultPreview(input: {
  readonly jobId: string;
  readonly ordinal: number;
  readonly beforeBlob: Blob | null;
  readonly afterBlob: Blob | null;
  readonly width?: number | null;
  readonly height?: number | null;
  readonly updatedAt?: number;
}): Promise<void> {
  const beforeBlob = input.beforeBlob instanceof Blob && input.beforeBlob.size > 0 ? input.beforeBlob : null;
  const afterBlob = input.afterBlob instanceof Blob && input.afterBlob.size > 0 ? input.afterBlob : null;
  if (!beforeBlob && !afterBlob) return;
  const byteLength = (beforeBlob?.size ?? 0) + (afterBlob?.size ?? 0);
  if (byteLength > MAX_BATCH_RESULT_PREVIEW_TOTAL_BYTES || deletedJobs.has(input.jobId)) return;

  const record: BatchResultPreviewRecord = Object.freeze({
    id: previewKey(input.jobId, input.ordinal),
    jobId: input.jobId,
    ordinal: input.ordinal,
    beforeBlob,
    afterBlob,
    width: input.width ?? null,
    height: input.height ?? null,
    updatedAt: input.updatedAt ?? Date.now(),
    byteLength,
  });
  rememberSessionPreview(record);

  const db = await openPreviewDatabase();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BATCH_RESULT_PREVIEWS_STORE, 'readwrite');
      const store = tx.objectStore(BATCH_RESULT_PREVIEWS_STORE);
      store.put(record);
      const getAllRequest = store.index('byUpdatedAt').getAll();
      getAllRequest.onsuccess = () => {
        const all = (getAllRequest.result as unknown[])
          .map(normalizeStoredPreview)
          .filter((entry): entry is BatchResultPreviewRecord => entry !== null)
          .sort((a, b) => b.updatedAt - a.updatedAt);
        let retainedBytes = 0;
        for (const [index, entry] of all.entries()) {
          retainedBytes += entry.byteLength;
          if (index >= MAX_BATCH_RESULT_PREVIEW_RECORDS || retainedBytes > MAX_BATCH_RESULT_PREVIEW_TOTAL_BYTES) {
            store.delete(entry.id);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Advisory preview persistence never fails a target.
  } finally {
    db.close();
  }
  // Another tab may have deleted the project, and this run with it, while the pictures were taken.
  if (await jobIsGone(input.jobId)) await deleteBatchResultPreviewsForJob(input.jobId);
}

export async function readBatchResultPreviewsForJob(
  jobId: string,
  signal?: AbortSignal,
): Promise<ReadonlyMap<number, BatchResultPreviewRecord>> {
  const map = new Map<number, BatchResultPreviewRecord>();
  for (const entry of sessionPreviews.values()) {
    if (entry.jobId === jobId) {
      map.set(entry.ordinal, entry);
    }
  }
  if (signal?.aborted) return map;

  const db = await openPreviewDatabase();
  if (!db) return map;
  try {
    const tx = db.transaction(BATCH_RESULT_PREVIEWS_STORE, 'readonly');
    const rawList: unknown[] = await idbRequestResult(
      tx.objectStore(BATCH_RESULT_PREVIEWS_STORE).index('byJobId').getAll(jobId),
      'Could not read batch result previews.',
    );
    if (!signal?.aborted) {
      for (const raw of rawList) {
        const parsed = normalizeStoredPreview(raw);
        if (parsed && parsed.jobId === jobId) {
          map.set(parsed.ordinal, parsed);
          rememberSessionPreview(parsed);
        }
      }
    }
  } catch {
    // Fall back to any in-memory entries already collected.
  } finally {
    db.close();
  }
  return map;
}

/** False when stored previews may be left, so the caller can try again. */
export async function deleteBatchResultPreviewsForJob(jobId: string): Promise<boolean> {
  deletedJobs.add(jobId);
  for (const [key, value] of sessionPreviews.entries()) {
    if (value.jobId === jobId) sessionPreviews.delete(key);
  }
  if (typeof indexedDB === 'undefined') return true;
  const db = await openPreviewDatabase();
  if (!db) return false;
  try {
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(BATCH_RESULT_PREVIEWS_STORE, 'readwrite');
      const store = tx.objectStore(BATCH_RESULT_PREVIEWS_STORE);
      const keysRequest = store.index('byJobId').getAllKeys(jobId);
      keysRequest.onsuccess = () => {
        for (const key of keysRequest.result) {
          store.delete(key);
        }
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  } finally {
    db.close();
  }
}

export function clearSessionBatchResultPreviews(): void {
  sessionPreviews.clear();
}

export interface BatchTargetPreviewCollector {
  begin(lease: AutomationTransientDocumentLease): Promise<void>;
  finish(lease: AutomationTransientDocumentLease): Promise<void>;
  persist(): Promise<void>;
  readonly leaseObserver: AutomationTransientLeaseObserverV1;
}

export function combineTransientLeaseObservers(
  first?: AutomationTransientLeaseObserverV1,
  second?: AutomationTransientLeaseObserverV1,
): AutomationTransientLeaseObserverV1 | undefined {
  if (!first) return second;
  if (!second) return first;
  return {
    async onOpened(lease) {
      await first.onOpened?.(lease);
      await second.onOpened?.(lease);
    },
    async onBeforeClose(lease) {
      await first.onBeforeClose?.(lease);
      await second.onBeforeClose?.(lease);
    },
  };
}

export function createBatchTargetPreviewCollector(
  jobId: string,
  ordinal: number,
  runtime: AutomationRuntime,
  guard?: AutomationRunGuard,
): BatchTargetPreviewCollector | null {
  const snapshotComposite = runtime.actions?.snapshotComposite;
  if (typeof snapshotComposite !== 'function') return null;

  let beforeBlob: Blob | null = null;
  let afterBlob: Blob | null = null;
  let width: number | null = null;
  let height: number | null = null;

  const collector: BatchTargetPreviewCollector = {
    async begin(lease) {
      try {
        guard?.assertActive();
        lease.assertActive();
        const snap = await snapshotComposite({
          documentId: lease.documentId,
          maxEdge: BATCH_RESULT_PREVIEW_MAX_EDGE,
          includeDataUrl: false,
        });
        guard?.assertActive();
        lease.assertActive();
        beforeBlob = snapshotToBlob(snap);
        if (snap) {
          width = snap.sourceWidth ?? snap.width ?? width;
          height = snap.sourceHeight ?? snap.height ?? height;
        }
      } catch {
        beforeBlob = null;
      }
    },
    async finish(lease) {
      try {
        guard?.assertActive();
        lease.assertActive();
        const snap = await snapshotComposite({
          documentId: lease.documentId,
          maxEdge: BATCH_RESULT_PREVIEW_MAX_EDGE,
          includeDataUrl: false,
        });
        guard?.assertActive();
        lease.assertActive();
        afterBlob = snapshotToBlob(snap);
        if (snap) {
          width = snap.sourceWidth ?? snap.width ?? width;
          height = snap.sourceHeight ?? snap.height ?? height;
        }
      } catch {
        afterBlob = null;
      }
    },
    async persist() {
      if (!beforeBlob && !afterBlob) return;
      await saveBatchResultPreview({
        jobId,
        ordinal,
        beforeBlob,
        afterBlob,
        width,
        height,
      });
    },
    leaseObserver: {
      onOpened: (lease) => collector.begin(lease),
      onBeforeClose: (lease) => collector.finish(lease),
    },
  };

  return collector;
}
