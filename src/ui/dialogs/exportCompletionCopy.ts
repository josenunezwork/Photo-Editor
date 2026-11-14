import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { formatExportBytes } from '@/lib/export/workspace';
import type { ExportRunRecord } from './exportWorkspaceModel';

export const EXPORT_COMPLETION_COPY = {
  details: 'Details',
  browserLimit: 'The browser received the download request. Check browser downloads for its final location and status.',
} as const;

export function exportCompletedSuccessfully(run: ExportRunRecord | null, error: string | null): boolean {
  return run !== null && run.outcome === 'finished' && error === null && run.files.length > 0
    && run.files.every((file) => file.status === 'download-requested' && !file.reason && !file.hadUnconfirmedRequest);
}

export const exportCompletedFileLine = (fileName: string, size: string) =>
  'Download requested: ' + fileName + ' · ' + size + ' · Browser downloads';

export function exportCompletionSummary(run: ExportRunRecord): string {
  const file = run.files[0];
  const target = run.targets[0];
  if (run.files.length === 1 && file && target) {
    const size = file.byteSize === undefined ? dimensionText(target.width, target.height) : formatExportBytes(file.byteSize);
    return exportCompletedFileLine(file.fileName, size);
  }
  const bytes = run.files.every((entry) => entry.byteSize !== undefined)
    ? ' · ' + formatExportBytes(run.files.reduce((total, entry) => total + entry.byteSize!, 0)) : '';
  return 'Downloads requested: ' + countNoun(run.files.length, 'file') + bytes + ' · Browser downloads';
}
