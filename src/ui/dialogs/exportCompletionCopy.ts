import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { formatExportBytes } from '@/lib/export/exportSizePresets';
import type { ExportRunRecord } from './exportWorkspaceModel';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

export const EXPORT_COMPLETION_COPY = {
  details: 'Details',
  /** Read per use: the desktop app saves straight to Downloads, a browser owns its downloads. */
  get browserLimit(): string {
    return savesGoStraightToDownloads()
      ? 'The file was sent to Downloads. Check there that it arrived.'
      : 'The browser received the download request. Check your browser’s downloads for its final location and status.';
  },
} as const;

export function exportCompletedSuccessfully(run: ExportRunRecord | null, error: string | null): boolean {
  return run !== null && run.outcome === 'finished' && error === null && run.files.length > 0
    && run.files.every((file) => file.status === 'download-requested' && !file.reason && !file.hadUnconfirmedRequest);
}

export const exportCompletedFileLine = (fileName: string, size: string) => savesGoStraightToDownloads()
  ? 'Saved to Downloads: ' + fileName + ' · ' + size
  : 'Sent to your browser’s downloads: ' + fileName + ' · ' + size;

export function exportCompletionSummary(run: ExportRunRecord): string {
  const file = run.files[0];
  const target = run.targets[0];
  if (run.files.length === 1 && file && target) {
    const size = file.byteSize === undefined ? dimensionText(target.width, target.height) : formatExportBytes(file.byteSize);
    return exportCompletedFileLine(file.fileName, size);
  }
  const bytes = run.files.every((entry) => entry.byteSize !== undefined)
    ? ' · ' + formatExportBytes(run.files.reduce((total, entry) => total + entry.byteSize!, 0)) : '';
  return savesGoStraightToDownloads()
    ? 'Saved to Downloads: ' + countNoun(run.files.length, 'file') + bytes
    : 'Sent to your browser’s downloads: ' + countNoun(run.files.length, 'file') + bytes;
}
