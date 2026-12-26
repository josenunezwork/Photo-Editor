import { FOLDER_EXPORT_LOCK, folderNameKey, writeFolderFile } from '@/lib/export/folderConflictWriter';
import { buildStoredZipBlob } from '@/lib/export/storedZip';

import { assembleCombinedPdfBlob, type CombinedPdfPageInput } from './combinedPdf';
import { CONVERT_MAX_WORKERS, type ConvertSettings } from './convertPhotosModel';
import type { ConvertWorkerReply, ConvertWorkerRequest } from './convertPhotos.worker';

export interface ConvertWorkerLike {
  onmessage: ((event: MessageEvent<ConvertWorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: ConvertWorkerRequest): void;
  terminate(): void;
}

export interface ConvertItemSuccess {
  readonly ok: true;
  readonly index: number;
  readonly blob: Blob;
  readonly previewBlob?: Blob;
  readonly pdfPageKind?: 'jpeg' | 'rgba';
  readonly dpi: number | null;
  readonly thumbBlob: Blob | null;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly hasTransparency: boolean;
  readonly flattenedTransparency: boolean;
  readonly fittedQuality: number | null;
  readonly resizedForCap: boolean;
  readonly overCap: boolean;
  readonly hadExif: boolean;
  readonly exifPreserved: boolean;
}

export interface ConvertItemFailure {
  readonly ok: false;
  readonly index: number;
  readonly error: string;
}

export type ConvertItemOutcome = ConvertItemSuccess | ConvertItemFailure;

export function convertWorkerPoolSize(env: { hardwareConcurrency?: number; deviceMemory?: number } = {}): number {
  const cores = env.hardwareConcurrency ?? (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined) ?? 4;
  const mem = env.deviceMemory ?? (typeof navigator !== 'undefined' ? (navigator as { deviceMemory?: number }).deviceMemory : undefined);
  const byMem = mem !== undefined && mem <= 2 ? 1 : mem !== undefined && mem <= 4 ? 2 : CONVERT_MAX_WORKERS;
  return Math.max(1, Math.min(CONVERT_MAX_WORKERS, byMem, Math.max(1, cores - 1)));
}

export function createConvertWorker(): ConvertWorkerLike {
  return new Worker(new URL('../exportEncode.worker.ts', import.meta.url), {
    type: 'module',
    name: 'convert-photos',
  }) as unknown as ConvertWorkerLike;
}

/**
 * Runs a batch of photo conversions across a bounded worker pool (at most 4 workers at once).
 * Each worker processes one file at a time and discards full-res pixels immediately, keeping
 * memory flat across 200 × 24 MP files. One broken file or crashed worker never stops the rest.
 */
export function runConvertBatch({
  files,
  settings,
  pdfPageCount,
  onStart,
  onOutcome,
  createWorker = createConvertWorker,
  maxWorkers = convertWorkerPoolSize(),
}: {
  readonly files: readonly File[];
  readonly settings: ConvertSettings;
  readonly pdfPageCount?: number;
  readonly onStart?: (index: number) => void;
  readonly onOutcome: (outcome: ConvertItemOutcome) => void;
  readonly createWorker?: () => ConvertWorkerLike;
  readonly maxWorkers?: number;
}): { readonly done: Promise<void>; readonly stop: () => void } {
  const limit = Math.max(1, Math.min(CONVERT_MAX_WORKERS, maxWorkers, files.length || 1));
  let nextIndex = 0;
  let stopped = false;
  let seq = 0;
  const activeWorkers = new Set<ConvertWorkerLike>();
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });

  const terminateAll = () => {
    for (const worker of activeWorkers) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    }
    activeWorkers.clear();
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    terminateAll();
    resolveDone();
  };

  if (files.length === 0) {
    resolveDone();
    return { done, stop };
  }

  let runningSlots = limit;
  const finishSlot = () => {
    runningSlots -= 1;
    if (runningSlots <= 0 && !stopped) {
      terminateAll();
      resolveDone();
    }
  };

  const runSlot = () => {
    let worker: ConvertWorkerLike | null = null;

    const releaseWorker = () => {
      if (!worker) return;
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      activeWorkers.delete(worker);
      worker = null;
    };

    const ensureWorker = (): ConvertWorkerLike => {
      if (!worker) {
        worker = createWorker();
        activeWorkers.add(worker);
      }
      return worker;
    };

    const dispatchNext = () => {
      if (stopped) {
        releaseWorker();
        return;
      }
      const index = nextIndex;
      if (index >= files.length) {
        releaseWorker();
        finishSlot();
        return;
      }
      nextIndex += 1;
      const file = files[index]!;
      const id = ++seq;
      onStart?.(index);

      let active: ConvertWorkerLike;
      try {
        active = ensureWorker();
      } catch {
        onOutcome({ ok: false, index, error: 'Could not start the converter.' });
        dispatchNext();
        return;
      }

      active.onmessage = ({ data }) => {
        if (stopped || data.id !== id || 'progress' in data) return;
        if (data.ok && data.task === 'convert') {
          onOutcome({
            ok: true,
            index,
            blob: data.blob,
            ...(data.previewBlob ? { previewBlob: data.previewBlob } : {}),
            ...(data.pdfPageKind ? { pdfPageKind: data.pdfPageKind } : {}),
            dpi: data.dpi,
            thumbBlob: data.thumbBlob,
            sourceWidth: data.sourceWidth,
            sourceHeight: data.sourceHeight,
            outputWidth: data.outputWidth,
            outputHeight: data.outputHeight,
            hasTransparency: data.hasTransparency,
            flattenedTransparency: data.flattenedTransparency,
            fittedQuality: data.fittedQuality,
            resizedForCap: data.resizedForCap,
            overCap: data.overCap,
            hadExif: data.hadExif,
            exifPreserved: data.exifPreserved,
          });
        } else {
          onOutcome({ ok: false, index, error: !data.ok ? data.error : 'Could not convert this file.' });
        }
        dispatchNext();
      };

      active.onerror = () => {
        if (stopped) return;
        // Isolate a crashed worker: replace it cleanly so remaining files still run.
        releaseWorker();
        onOutcome({ ok: false, index, error: 'Could not read or convert this file.' });
        dispatchNext();
      };

      try {
        active.postMessage({
          task: 'convert',
          id,
          file,
          settings,
          ...(pdfPageCount !== undefined ? { pdfPageCount } : {}),
        });
      } catch {
        releaseWorker();
        onOutcome({ ok: false, index, error: 'Could not read this file.' });
        dispatchNext();
      }
    };

    dispatchNext();
  };

  for (let slot = 0; slot < limit; slot += 1) {
    runSlot();
  }

  return { done, stop };
}

/** Decodes one original photo on demand in a short-lived worker for lossless side-by-side comparison. */
export function decodeOriginalForCompare(
  file: File,
  signal: AbortSignal,
  createWorker: () => ConvertWorkerLike = createConvertWorker,
): Promise<{ readonly blob: Blob; readonly width: number; readonly height: number }> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  const worker = createWorker();
  const id = 1;
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.onmessage = null;
      worker.onerror = null;
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.id !== id || 'progress' in data) return;
      cleanup();
      if (data.ok && data.task === 'preview-original') {
        resolve({ blob: data.blob, width: data.width, height: data.height });
      } else {
        reject(new Error(!data.ok ? data.error : 'Could not load original preview.'));
      }
    };
    worker.onerror = () => {
      cleanup();
      reject(new Error('Could not load original preview.'));
    };
    worker.postMessage({ task: 'preview-original', id, file });
  });
}

function runSingleWorkerBlobTask(
  request: Extract<ConvertWorkerRequest, { task: 'build-zip' | 'build-pdf' }>,
  options: {
    readonly signal?: AbortSignal;
    readonly onProgress?: (done: number, total: number) => void;
    readonly createWorker: () => ConvertWorkerLike;
  },
): Promise<Blob> {
  const { signal, onProgress, createWorker } = options;
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  const worker = createWorker();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.onmessage = null;
      worker.onerror = null;
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.id !== request.id) return;
      if ('progress' in data && data.progress) {
        onProgress?.(data.done, data.total);
        return;
      }
      cleanup();
      if ('ok' in data && data.ok && (data.task === 'build-zip' || data.task === 'build-pdf')) {
        resolve(data.blob);
      } else {
        reject(new Error('ok' in data && !data.ok ? data.error : 'Could not finish packing files.'));
      }
    };
    worker.onerror = () => {
      cleanup();
      reject(new Error('Could not finish packing files.'));
    };
    worker.postMessage(request);
  });
}

export interface PackWorkerOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number) => void;
  readonly createWorker?: () => ConvertWorkerLike;
}

/**
 * Assembles a single multi-page PDF off the main thread in a short-lived worker so 200 × 24 MP
 * batches never freeze the window or hold more than one decoded RGBA page in RAM.
 */
export async function buildCombinedPdf(
  pages: readonly CombinedPdfPageInput[],
  options: PackWorkerOptions = {},
): Promise<Blob> {
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (options.createWorker || typeof Worker !== 'undefined') {
    return runSingleWorkerBlobTask(
      { task: 'build-pdf', id: 1, pages },
      {
        signal: options.signal,
        onProgress: options.onProgress,
        createWorker: options.createWorker ?? createConvertWorker,
      },
    );
  }
  return assembleCombinedPdfBlob(pages, {
    isLive: () => !options.signal?.aborted,
    onProgress: options.onProgress,
  });
}

/**
 * Packs converted output Blobs into a stored ZIP64 archive off the main thread using the shared
 * `storedZip.ts` writer. Supports immediate cancellation via `AbortSignal`.
 */
export async function buildConvertedZip(
  entries: readonly { readonly name: string; readonly blob: Blob }[],
  options: PackWorkerOptions = {},
): Promise<Blob> {
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (options.createWorker || typeof Worker !== 'undefined') {
    return runSingleWorkerBlobTask(
      { task: 'build-zip', id: 1, entries },
      {
        signal: options.signal,
        onProgress: options.onProgress,
        createWorker: options.createWorker ?? createConvertWorker,
      },
    );
  }
  return buildStoredZipBlob(entries, {
    isLive: () => !options.signal?.aborted,
    onProgress: options.onProgress,
  });
}

export interface FolderSaveProgress {
  readonly saved: number;
  readonly total: number;
  readonly folderName: string;
}

/** Saves converted files into a user-chosen folder using `keep-both` so existing files are never overwritten. */
export async function saveConvertedToFolder(
  directory: FileSystemDirectoryHandle,
  entries: readonly { readonly name: string; readonly blob: Blob }[],
  isLive: () => boolean,
  onProgress?: (progress: FolderSaveProgress) => void,
): Promise<{ readonly saved: number; readonly stopped: boolean }> {
  const names = new Set<string>();
  const plannedNames = new Set(entries.map((entry) => folderNameKey(entry.name)));
  let saved = 0;

  const run = async () => {
    for (const entry of entries) {
      if (!isLive()) return { saved, stopped: true };
      const file = new File([entry.blob], entry.name, { type: entry.blob.type });
      const result = await writeFolderFile(directory, file, entry.name, {
        policy: 'keep-both',
        current: isLive,
        names,
        plannedNames,
      });
      if (result.status === 'stopped') return { saved, stopped: true };
      if (result.status === 'written') {
        saved += 1;
        onProgress?.({ saved, total: entries.length, folderName: directory.name });
      }
    }
    return { saved, stopped: false };
  };

  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks?.request) {
    return locks.request(FOLDER_EXPORT_LOCK, run);
  }
  return run();
}
