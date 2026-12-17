import { Zip, ZipPassThrough } from 'fflate';

import { automationExportFileName } from '@/lib/automation/recipe/runtime';
import type { RecordedProjectRasterV1, RecordedProjectRunRowV1 } from '@/lib/automation/recorded/recordedProjectRun';
import { writeFolderFile } from '@/lib/export/folderConflictWriter';
import { batchExportBaseName, reserveExportFileName } from '@/lib/library/batchExportNames';

/** The picked folder; writes go through the shared conflict writer, which never overwrites. */
export type ExportAllDirectory = FileSystemDirectoryHandle;

/** A run row either route produces: recorded automations and saved role methods; `output` null means held. */
export interface ExportAllRow {
  readonly photoId: string;
  readonly output: unknown;
}

export interface ExportAllDeps<Row extends ExportAllRow = RecordedProjectRunRowV1> {
  /** Re-renders one ready row; null when its source or output digest no longer matches. */
  readonly reproduce: (row: Row) => Promise<RecordedProjectRasterV1 | null>;
  readonly encode: (raster: RecordedProjectRasterV1) => Uint8Array;
  readonly title: (photoId: string) => string;
  /** Present where the browser can pick a folder; otherwise one zip is downloaded. */
  readonly pickDirectory?: () => Promise<ExportAllDirectory>;
  readonly download: (blob: Blob, name: string) => void;
  readonly onProgress: (done: number, total: number) => void;
  readonly signal: AbortSignal;
  /** Where the zip is staged on disk; defaults to the browser's storage. Without it the zip is built in memory. */
  readonly storage?: StorageManager;
}

export interface ExportAllResult {
  readonly kind: 'folder' | 'zip';
  readonly written: number;
  readonly total: number;
  readonly skipped: readonly { photoId: string; reason: 'changed' | 'write' }[];
  readonly cancelled: boolean;
}

const photos = (count: number) => `${count} photo${count === 1 ? '' : 's'}`;

export const EXPORT_ALL_COPY = {
  progress: (done: number, total: number) => `Exporting ${done} of ${total}`,
  failed: 'The export stopped. Check the folder, then try again.',
  done: (result: ExportAllResult) => {
    const changed = result.skipped.filter(item => item.reason === 'changed').length;
    const unsaved = result.skipped.length - changed;
    const skipped = (changed ? ` ${changed} skipped because ${changed === 1 ? 'it' : 'they'} changed since the run.` : '')
      + (unsaved ? ` ${unsaved} could not be saved.` : '');
    if (result.written === 0 && !result.cancelled) return `Nothing was exported.${skipped}`;
    if (result.cancelled) {
      return result.kind === 'zip' ? 'Stopped. No zip was made.'
        : `Stopped. ${result.written} of ${photos(result.total)} saved to the folder.`;
    }
    return `Exported ${photos(result.written)} ${result.kind === 'zip' ? 'as a zip' : 'to the folder'}.${skipped}`;
  },
} as const;

/** Stem budget: leaves room for `-result`, two ` (NNNN)` suffixes (reserved name, then folder keep-both) and `.png` inside 255 bytes. */
const STEM_BYTE_BUDGET = 200;

/** Replaces each run of C1 controls with one `_` and cuts the stem on a character boundary so the final name always fits. */
function fitStem(stem: string): string {
  const encoder = new TextEncoder();
  let out = '';
  let bytes = 0;
  for (const char of stem.replace(/[\u0080-\u009f]+/g, '_')) {
    const size = encoder.encode(char).length;
    if (bytes + size > STEM_BYTE_BUDGET) break;
    out += char;
    bytes += size;
  }
  return out || 'document';
}

/** The one file name a photo's exported result gets, from Export Copy and from the bulk exports alike. */
export function recordedExportFileName(title: string): string {
  return automationExportFileName(fitStem(batchExportBaseName(title)), 'result', 'png');
}

const ZIP_STAGING_DIRECTORY = 'recorded-export-staging';
const STALE_STAGED_MS = 24 * 60 * 60 * 1000;
/** Only names `openStagedZip` creates: `<ms>-<uuid>.zip`. */
const STAGED_NAME = /^([0-9]+)-[0-9a-f-]+\.zip$/;
/** Queued bytes allowed to wait for the disk before the export waits; keeps memory bounded on slow disks. */
const STAGED_QUEUE_CAP = 1024 * 1024;

interface StagedZip {
  readonly write: (chunk: Uint8Array) => void;
  /** Waits for the disk once queued bytes pass the cap; throws the first write error so the export stops promptly. */
  readonly drain: (signal: AbortSignal) => Promise<void>;
  /** Resolves once every queued write landed and the file closed; rejects with the first write error. */
  readonly finish: (signal: AbortSignal) => Promise<File | null>;
  readonly discard: () => Promise<void>;
}

/** True when the promise settled first, false when the signal aborted first; a stuck write cannot hold Cancel. */
async function settledBeforeAbort(promise: Promise<unknown>, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  let onAbort = () => {};
  const aborted = new Promise<false>(resolve => { onAbort = () => resolve(false); signal.addEventListener('abort', onAbort, { once: true }); });
  try {
    return await Promise.race([promise.then(() => true as const), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Opens a temp file in origin-private storage for the zip; null when storage or `createWritable` is unavailable. */
async function openStagedZip(storage: StorageManager | undefined): Promise<StagedZip | null> {
  if (typeof storage?.getDirectory !== 'function') return null;
  let directory = null as FileSystemDirectoryHandle | null;
  const tempName = `${Date.now()}-${crypto.randomUUID()}.zip`;
  try {
      const root = await storage.getDirectory();
      directory = await root.getDirectoryHandle(ZIP_STAGING_DIRECTORY, { create: true });
      // Prune archives an earlier crashed export left behind.
      const iterable = directory as unknown as { entries?: () => AsyncIterable<[string, unknown]> };
      if (iterable.entries) {
        for await (const [name] of iterable.entries()) {
          const match = STAGED_NAME.exec(name);
          if (match && Date.now() - Number(match[1]) > STALE_STAGED_MS) await directory.removeEntry(name).catch(() => {});
        }
      }
      const handle = await directory.getFileHandle(tempName, { create: true });
      if (!handle.createWritable) throw new Error('no writable');
      const writer = await handle.createWritable();
      const dir = directory;
      let queue = Promise.resolve();
      let failure = null as unknown;
      let failed = false;
      let queued = 0;
      return {
        write(chunk) {
          const copy = new Uint8Array(chunk);
          queued += copy.byteLength;
          queue = queue.then(async () => { if (!failed) await writer.write(copy); })
            .catch((error: unknown) => { if (!failed) { failed = true; failure = error; } })
            .finally(() => { queued -= copy.byteLength; });
        },
        async drain(signal) {
          if (failed) throw failure;
          if (queued <= STAGED_QUEUE_CAP) return;
          if (!await settledBeforeAbort(queue, signal)) return;
          if (failed) throw failure;
        },
        async finish(signal) {
          if (!await settledBeforeAbort(queue, signal)) return null;
          if (failed) throw failure;
          await writer.close();
          return handle.getFile();
        },
        async discard() {
          // Abort first so a stuck write cannot hold Cancel; the queue settles on its own and then retries the remove.
          failed = true;
          await writer.abort?.().catch(() => {});
          await dir.removeEntry(tempName).catch(() => {});
          void queue.then(() => dir.removeEntry(tempName)).catch(() => {});
        },
      };
    } catch {
      await directory?.removeEntry(tempName).catch(() => {});
      return null;
    }
  }

  export function exportAllAvailable(rows: readonly ExportAllRow[]): boolean {
    return rows.some(row => row.output !== null);
  }

  /** Browser folder picker when supported; undefined sends the export to a zip. */
  export function browserDirectoryPicker(): (() => Promise<ExportAllDirectory>) | undefined {
    const picker = (globalThis as { showDirectoryPicker?: (options?: { mode: 'readwrite' }) => Promise<ExportAllDirectory> }).showDirectoryPicker;
    return picker ? () => picker.call(globalThis, { mode: 'readwrite' }) : undefined;
  }

  /**
   * Exports every ready row, one photo at a time: each is re-rendered, checked against its digests, encoded and
   * written before the next is read, so only one raster is alive. Held rows are never planned. Cancel stops before
   * the next photo; files already in the folder stay, and a cancelled zip is never offered.
   */
  export async function exportAllRecordedReady<Row extends ExportAllRow = RecordedProjectRunRowV1>(rows: readonly Row[],
    deps: ExportAllDeps<Row>): Promise<ExportAllResult> {
    const planned = rows.filter(row => row.output !== null);
    const total = planned.length;
    const directory = deps.pickDirectory ? await deps.pickDirectory() : null;
    const kind = directory ? 'folder' : 'zip';
    const used = new Set<string>();
    const skipped: { photoId: string; reason: 'changed' | 'write' }[] = [];
    // Each chunk is copied into its own Blob as it arrives, so encoded arrays are never held until the end.
    const parts: Blob[] = [];
    let zipError = null as unknown;
    const staged = directory ? null : await openStagedZip(deps.storage ?? (typeof navigator === 'undefined' ? undefined : navigator.storage));
    const zip = directory ? null : new Zip((error, chunk) => {
      if (error) zipError = error;
      else if (staged) staged.write(chunk);
      else parts.push(new Blob([new Uint8Array(chunk)]));
    });
    const folderNames = new Set<string>();
    let written = 0;
    let done = 0;
    let keepStaged = false;
    let cancelled = false;
    try {
    for (const row of planned) {
      if (deps.signal.aborted) break;
      const raster = await deps.reproduce(row);
      if (deps.signal.aborted) break;
      if (!raster) {
        skipped.push({ photoId: row.photoId, reason: 'changed' });
      } else {
        const bytes = deps.encode(raster);
        const stem = recordedExportFileName(deps.title(row.photoId)).replace(/\.png$/, '');
        const name = reserveExportFileName(stem, '.png', used);
        if (directory) {
          // keep-both: a file already in the folder is never replaced; a failed write is aborted by the writer.
          // Cancel is checked between photos, so the fence stays open for the photo in flight.
          try {
            await writeFolderFile(directory, new File([new Uint8Array(bytes)], name, { type: 'image/png' }), name,
              { policy: 'keep-both', current: () => true, names: folderNames, plannedNames: used });
          } catch {
            // One photo the folder refuses must not stop the rest; the done line says how many were not saved.
            skipped.push({ photoId: row.photoId, reason: 'write' });
            done += 1;
            deps.onProgress(done, total);
            continue;
          }
        } else {
          const entry = new ZipPassThrough(name);
          zip!.add(entry);
          entry.push(bytes, true);
          await staged?.drain(deps.signal);
        }
        written += 1;
      }
      done += 1;
      deps.onProgress(done, total);
    }
    cancelled = deps.signal.aborted;
    if (zip && !cancelled && written > 0) {
      zip.end();
      if (zipError) throw zipError;
      const archive = staged ? await staged.finish(deps.signal) : new Blob(parts, { type: 'application/zip' });
      // finish() awaits the disk, so Cancel may have been pressed meanwhile: a cancelled zip is never offered.
      cancelled = deps.signal.aborted;
      if (!cancelled && archive) {
        deps.download(archive, 'ready-photos.zip');
        keepStaged = true;
      }
    }
  } finally {
    // The download reads the disk-backed file after the click, so a delivered archive stays for the next prune.
    if (staged && !keepStaged) await staged.discard();
  }
  return { kind, written: cancelled && zip ? 0 : written, total, skipped, cancelled };
}
