import { Zip, ZipPassThrough } from 'fflate';

import { automationExportFileName } from '@/lib/automation/recipe/runtime';
import type { RecordedProjectRasterV1, RecordedProjectRunRowV1 } from '@/lib/automation/recorded/recordedProjectRun';
import { reserveExportFileName } from '@/lib/library/batchExportNames';

/** The slice of a File System Access directory handle this export writes through. */
export interface ExportAllDirectory {
  getFileHandle(name: string, options: { create: true }): Promise<{
    createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
  }>;
}

export interface ExportAllDeps {
  /** Re-renders one ready row; null when its source or output digest no longer matches. */
  readonly reproduce: (row: RecordedProjectRunRowV1) => Promise<RecordedProjectRasterV1 | null>;
  readonly encode: (raster: RecordedProjectRasterV1) => Uint8Array;
  readonly title: (photoId: string) => string;
  /** Present where the browser can pick a folder; otherwise one zip is downloaded. */
  readonly pickDirectory?: () => Promise<ExportAllDirectory>;
  readonly download: (blob: Blob, name: string) => void;
  readonly onProgress: (done: number, total: number) => void;
  readonly signal: AbortSignal;
}

export interface ExportAllResult {
  readonly kind: 'folder' | 'zip';
  readonly written: number;
  readonly total: number;
  readonly skipped: readonly { photoId: string; reason: 'changed' }[];
  readonly cancelled: boolean;
}

const photos = (count: number) => `${count} photo${count === 1 ? '' : 's'}`;

export const EXPORT_ALL_COPY = {
  progress: (done: number, total: number) => `Exporting ${done} of ${total}`,
  failed: 'The export stopped. Check the folder, then try again.',
  done: (result: ExportAllResult) => {
    const skipped = result.skipped.length
      ? ` ${result.skipped.length} skipped because ${result.skipped.length === 1 ? 'it' : 'they'} changed since the run.` : '';
    if (result.cancelled) {
      return result.kind === 'zip' ? 'Stopped. No zip was made.'
        : `Stopped. ${result.written} of ${photos(result.total)} saved to the folder.`;
    }
    return `Exported ${photos(result.written)} ${result.kind === 'zip' ? 'as a zip' : 'to the folder'}.${skipped}`;
  },
} as const;

export function exportAllAvailable(rows: readonly RecordedProjectRunRowV1[]): boolean {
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
export async function exportAllRecordedReady(rows: readonly RecordedProjectRunRowV1[], deps: ExportAllDeps): Promise<ExportAllResult> {
  const planned = rows.filter(row => row.output !== null);
  const total = planned.length;
  const directory = deps.pickDirectory ? await deps.pickDirectory() : null;
  const kind = directory ? 'folder' : 'zip';
  const used = new Set<string>();
  const skipped: { photoId: string; reason: 'changed' }[] = [];
  const chunks: Uint8Array[] = [];
  let zipError = null as unknown;
  const zip = directory ? null : new Zip((error, chunk) => { if (error) zipError = error; else chunks.push(chunk); });
  let written = 0;
  let done = 0;
  for (const row of planned) {
    if (deps.signal.aborted) break;
    const raster = await deps.reproduce(row);
    if (deps.signal.aborted) break;
    if (!raster) {
      skipped.push({ photoId: row.photoId, reason: 'changed' });
    } else {
      const bytes = deps.encode(raster);
      const stem = automationExportFileName(deps.title(row.photoId), 'result', 'png').replace(/\.png$/, '');
      const name = reserveExportFileName(stem, '.png', used);
      if (directory) {
        const writable = await (await directory.getFileHandle(name, { create: true })).createWritable();
        await writable.write(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
        await writable.close();
      } else {
        const entry = new ZipPassThrough(name);
        zip!.add(entry);
        entry.push(bytes, true);
      }
      written += 1;
    }
    done += 1;
    deps.onProgress(done, total);
  }
  const cancelled = deps.signal.aborted;
  if (zip && !cancelled && written > 0) {
    zip.end();
    if (zipError) throw zipError;
    deps.download(new Blob(chunks.map(chunk => new Uint8Array(chunk)), { type: 'application/zip' }), 'ready-photos.zip');
  }
  return { kind, written: cancelled && zip ? 0 : written, total, skipped, cancelled };
}
