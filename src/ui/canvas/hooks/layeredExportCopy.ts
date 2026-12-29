import { byteSizeText } from '@/lib/shell/byteFormat';
import { savesGoStraightToDownloads } from './projectSaveCopy';

export const LAYERED_EXPORT_UNAVAILABLE_COPY = 'The canvas is not ready for export. Check the canvas before trying again.';
export const LAYERED_EXPORT_COPY = {
  noDocument: 'Open or create a document before exporting a layered file.',
  busy: 'Wait for the current export review or document operation before preparing another layered export.',
  activeEdit: 'Finish or cancel the active edit before preparing a layered export.',
  pending: 'Wait for the current edit to finish before preparing a layered export.',
  changed: 'The document changed while the export was being prepared. Prepare it again.',
  retired: 'This export preparation was canceled. No download was requested.',
  cleanup: 'The editor could not finish preparing the export. No download was requested. Save any open edits and reload if the editor stays busy.',
  tooLarge: (limit: number) => `This prepared file is over the ${byteSizeText(limit)} review limit. No download was requested. Reduce the document size before preparing it again.`,
  nothingShown: 'There is nothing to export: none of these layers shows anything.',
  failed: 'The layered file could not be prepared. No download was requested. Review the document and try again.',
  reviewFailed: 'The export review could not open. No download was requested. Prepare the export again.',
  requested: (fileName: string, warningSummary?: string | null) => (savesGoStraightToDownloads()
    ? `Saved “${fileName}” to Downloads.`
    : `Sent “${fileName}” to your browser’s downloads; saving to disk is not confirmed.`) + (warningSummary ? ` ${warningSummary}` : ''),
  unconfirmed: (fileName: string) => savesGoStraightToDownloads()
    ? `Saving “${fileName}” to Downloads could not be confirmed. Check your Downloads folder before preparing another export.`
    : `The download request for “${fileName}” could not be confirmed. Check your browser downloads before preparing another export.`,
} as const;

/** The finish line after Export Image: where the file went, on desktop and in a browser. */
export function imageExportedCopy(fileName: string): string {
  return savesGoStraightToDownloads() ? `Saved ${fileName} to Downloads` : `Sent ${fileName} to your browser’s downloads`;
}
