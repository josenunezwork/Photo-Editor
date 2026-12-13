import { Zip, ZipPassThrough } from 'fflate';

import { automationExportFileName } from '@/lib/automation/recipe/runtime';
import type { RecordedProjectRasterV1, RecordedProjectRunRowV1 } from '@/lib/automation/recorded/recordedProjectRun';
import { writeFolderFile } from '@/lib/export/folderConflictWriter';
import { batchExportBaseName, reserveExportFileName } from '@/lib/library/batchExportNames';

/** The picked folder; writes go through the shared conflict writer, which never overwrites. */
export type ExportAllDirectory = FileSystemDirectoryHandle;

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
  const skipped: { photoId: string; reason: 'changed' | 'write' }[] = [];
  // Each chunk is copied into its own Blob as it arrives, so encoded arrays are never held until the end.
  const parts: Blob[] = [];
  let zipError = null as unknown;
  const zip = directory ? null : new Zip((error, chunk) => { if (error) zipError = error; else parts.push(new Blob([new Uint8Array(chunk)])); });
  const folderNames = new Set<string>();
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
      const stem = automationExportFileName(fitStem(batchExportBaseName(deps.title(row.photoId))), 'result', 'png').replace(/\.png$/, '');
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
    deps.download(new Blob(parts, { type: 'application/zip' }), 'ready-photos.zip');
  }
  return { kind, written: cancelled && zip ? 0 : written, total, skipped, cancelled };
}
