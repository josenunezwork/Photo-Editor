import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { ExportDeliveryReceipt, ExportDeliveryReceiptFile } from '@/ui/dialogs/exportDeliveryReceiptModel';

export const EXPORT_DELIVERY_RECEIPT_COPY = {
  title: 'Historical Delivery Details',
  close: 'Close Delivery Details',
  plan: 'This report describes the latest settled delivery plan, including continuations. It retains the latest per-file status and earlier uncertainty, not an attempt history. It offers no retry or export action.',
  handoff: 'A requested download records the browser handoff. Check browser downloads and the destination to confirm disk arrival. An unconfirmed request may have downloaded a file.',
  names: 'Recorded file names use the native outcome when supplied. Files without a native outcome retain their planned name.',
  source: 'Captured source',
  sourceId: 'Document ID',
  layerId: 'Layer ID',
  scope: 'Submitted scope',
  plannedName: 'Planned file name',
  returnedName: 'Recorded file name',
  dimensions: 'Planned dimensions',
  settings: 'Submitted file settings',
  requested: 'Download requested',
  unconfirmed: 'Download request unconfirmed',
  notRequested: 'Not requested',
  omitted: 'Omitted by you; this does not confirm delivery or cancel an earlier browser request.',
  earlier: 'An earlier download request remains unconfirmed, independently of the latest status.',
  sourceChanged: 'The source changed before the next file was captured.',
  author: 'Author',
  copyright: 'Copyright',
  description: 'Description',
  metadata: 'Submitted metadata',
  noMetadata: 'No metadata included',
  noLimit: 'Per-file byte limit: Unlimited',
  finished: 'Plan settled',
  stopped: 'Stopped at a file boundary',
  failed: 'Delivery plan ended with an error',
  changed: 'Plan ended after a source change',
} as const;

export const exportReceiptOutcome = (outcome: ExportDeliveryReceipt['outcome']) =>
  outcome === 'finished' ? EXPORT_DELIVERY_RECEIPT_COPY.finished : outcome === 'stopped' ? EXPORT_DELIVERY_RECEIPT_COPY.stopped
    : outcome === 'source-changed' ? EXPORT_DELIVERY_RECEIPT_COPY.changed : EXPORT_DELIVERY_RECEIPT_COPY.failed;
export const exportReceiptSource = (source: NonNullable<ExportDeliveryReceipt['details']>['source']) =>
  '“' + source.documentName + '” · Revision ' + source.documentRevision.toString()
    + ' · ' + dimensionText(source.documentWidth, source.documentHeight) + ' · ' + source.documentDpi.toString() + ' dpi'
    + (source.activeLayerName ? ' · Layer “' + source.activeLayerName + '”' : '');
export const exportReceiptScope = (scope: NonNullable<ExportDeliveryReceipt['details']>['scope']) =>
  scope === 'active-layer' ? 'Layer' : scope === 'selection' ? 'Selection' : 'Document';
export const exportReceiptFileSettings = (file: ExportDeliveryReceiptFile) =>
  (file.format === 'webp' ? 'WebP' : file.format.toUpperCase()) + ' · ' + file.bitDepth.toString() + '-bit'
    + ' · Matte: ' + file.background + (file.quality === undefined ? '' : ' · Quality: ' + Math.round(file.quality * 100).toString() + '%')
    + ' · Scale: ' + (file.scale * 100).toString() + '%' + (file.suffix ? ' · Suffix: “' + file.suffix + '”' : '');
export const exportReceiptByteLimit = (maximum: number | undefined) => maximum === undefined
  ? EXPORT_DELIVERY_RECEIPT_COPY.noLimit : 'Per-file byte limit: ' + countNoun(maximum, 'byte');
export const exportReceiptFileCount = (total: number, queued: number) =>
  countNoun(total, 'selected file') + ' / ' + countNoun(queued, 'prepared file') + '. Unselected files are outside this plan.';
