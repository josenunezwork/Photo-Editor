import { formatDpi } from '@/lib/document/documentStats';
import { exportLimitText } from '@/lib/export/exportByteText';
import { countNoun, dimensionText, percentText } from '@/lib/shell/copyFormat';
import type { ExportDeliveryReceipt, ExportDeliveryReceiptFile } from '@/ui/dialogs/exportDeliveryReceiptModel';

export const EXPORT_DELIVERY_RECEIPT_COPY = {
  title: 'File details',
  close: 'Close',
  filesLabel: 'Exported files',
  notesLabel: 'Export notes',
  supportDetails: 'Details for support',
  plan: 'Read-only record of the last export. You can’t retry or export from here.',
  handoff: '“Sent to Downloads” means the browser was asked to download the file. Check your Downloads folder to be sure. A file marked “Not sure it downloaded” may still have downloaded.',
  names: 'File names show what the browser saved when known, otherwise the planned name.',
  source: 'Source',
  sourceId: 'Document ID',
  layerId: 'Layer ID',
  scope: 'Exported',
  plannedName: 'Planned name',
  returnedName: 'File name',
  dimensions: 'Size',
  settings: 'File settings',
  requested: 'Sent to Downloads',
  unconfirmed: 'Not sure it downloaded',
  notRequested: 'Not sent',
  omitted: 'You skipped this file. That doesn’t cancel a download the browser already started.',
  earlier: 'An earlier attempt at this file may also have downloaded.',
  sourceChanged: 'The photo changed before the next file was made.',
  author: 'Author',
  copyright: 'Copyright',
  description: 'Description',
  metadata: 'Metadata',
  noMetadata: 'No metadata included',
  noLimit: 'No file-size limit',
  finished: 'Finished',
  stopped: 'Stopped between files',
  failed: 'Ended with an error',
  changed: 'Ended because the photo changed',
} as const;

export const exportReceiptOutcome = (outcome: ExportDeliveryReceipt['outcome']) =>
  outcome === 'finished' ? EXPORT_DELIVERY_RECEIPT_COPY.finished : outcome === 'stopped' ? EXPORT_DELIVERY_RECEIPT_COPY.stopped
    : outcome === 'source-changed' ? EXPORT_DELIVERY_RECEIPT_COPY.changed : EXPORT_DELIVERY_RECEIPT_COPY.failed;
export const exportReceiptSource = (source: NonNullable<ExportDeliveryReceipt['details']>['source']) =>
  '“' + source.documentName + '” · Version ' + source.documentRevision.toString()
    + ' · ' + dimensionText(source.documentWidth, source.documentHeight) + ' · ' + formatDpi(source.documentDpi) + ' dpi'
    + (source.activeLayerName ? ' · Layer “' + source.activeLayerName + '”' : '');
export const exportReceiptScope = (scope: NonNullable<ExportDeliveryReceipt['details']>['scope']) =>
  scope === 'active-layer' ? 'Layer' : scope === 'selection' ? 'Selection' : 'Whole image';
export const exportReceiptFileSettings = (file: ExportDeliveryReceiptFile) =>
  (file.format === 'webp' ? 'WebP' : file.format.toUpperCase()) + ' · ' + file.bitDepth.toString() + '-bit'
    + ' · Background: ' + file.background + (file.quality === undefined ? '' : ' · Quality: ' + Math.round(file.quality * 100).toString() + '%')
    + ' · Scale: ' + percentText(file.scale, 2) + (file.suffix ? ' · Suffix: “' + file.suffix + '”' : '');
export const exportReceiptFileValue = (file: ExportDeliveryReceiptFile) => {
  const format = file.format === 'webp' ? 'WebP' : file.format.toUpperCase();
  const quality = file.quality === undefined ? '' : ' ' + Math.round(file.quality * 100).toString() + '%';
  return file.width.toLocaleString('en-US') + ' × ' + file.height.toLocaleString('en-US') + ' · ' + format + quality;
};
export const exportReceiptMoreFiles = (count: number) => countNoun(count, 'more file');
export const exportReceiptByteLimit = (maximum: number | undefined) => maximum === undefined
  ? EXPORT_DELIVERY_RECEIPT_COPY.noLimit : 'Files up to ' + exportLimitText(maximum);
export const exportReceiptFileCount = (total: number, queued: number) =>
  countNoun(total, 'file') + ' chosen · ' + countNoun(queued, 'file') + ' prepared. Files you didn’t choose aren’t included.';
