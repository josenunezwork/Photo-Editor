import { CircleHelp, Download, Minus } from 'lucide-react';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { ExportDeliveryReceiptReviewProps } from '@/ui/dialogs/ExportDeliveryReceiptOwner';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY } from '@/ui/dialogs/exportDeliveryReceiptOwnerCopy';
import {
  EXPORT_DELIVERY_RECEIPT_COPY as COPY, exportReceiptByteLimit, exportReceiptFileCount,
  exportReceiptFileSettings, exportReceiptOutcome, exportReceiptScope, exportReceiptSource,
} from './exportDeliveryReceiptCopy';

/** In-place metadata inspection receives no live record or delivery callback. */
export function ExportDeliveryReceiptReview({ receipt, onReturn }: ExportDeliveryReceiptReviewProps) {
  const details = receipt.details;
  return <section id="export-delivery-receipt-review" aria-label={COPY.title}
    className="space-y-3 rounded border border-accent-muted bg-input p-3 text-[11px] leading-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold text-primary">{COPY.title}</h4>
      <button className="focus-ring min-h-8 rounded border border-border bg-panel px-2 text-[11px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
        onClick={(event) => onReturn(event.currentTarget)} type="button">{COPY.close}</button>
    </div>
    <p className="text-primary">{exportReceiptOutcome(receipt.outcome)}</p>
    <p className="text-secondary">{COPY.plan}</p>
    <p className="text-secondary">{COPY.handoff}</p>
    <p className="text-secondary">{COPY.names}</p>
    {details ? <>
      <dl className="space-y-1 break-words text-secondary">
        <div><dt className="font-medium text-primary">{COPY.source}</dt><dd>{exportReceiptSource(details.source)}</dd></div>
        <div><dt>{COPY.sourceId}</dt><dd className="break-all">{details.source.documentId}</dd></div>
        {details.source.activeLayerId ? <div><dt>{COPY.layerId}</dt><dd className="break-all">{details.source.activeLayerId}</dd></div> : null}
        <div><dt>{COPY.scope}</dt><dd>{exportReceiptScope(details.scope)}</dd></div>
      </dl>
      <p className="text-secondary">{exportReceiptFileCount(receipt.counts.total, details.queuedCount)}</p>
      <ol className="space-y-2">
        {details.files.map((file, index) => <li key={index} className="space-y-1 rounded border border-border bg-panel p-2">
          <dl className="space-y-1 text-secondary">
            <div><dt className="font-medium text-primary">{COPY.returnedName}</dt><dd className="break-all">{file.fileName}</dd></div>
            <div><dt>{COPY.plannedName}</dt><dd className="break-all">{file.plannedFileName}</dd></div>
            <div><dt>{COPY.dimensions}</dt><dd>{dimensionText(file.width, file.height)}</dd></div>
            <div><dt>{COPY.settings}</dt><dd className="break-words">{exportReceiptFileSettings(file)}</dd></div>
          </dl>
          <p className="text-secondary">{exportReceiptByteLimit(file.maxBytes)}</p>
          <p className="flex items-center gap-1 font-medium text-primary">
            {file.status === 'download-requested' ? <Download aria-hidden="true" className="size-3" />
              : file.status === 'request-unconfirmed' ? <CircleHelp aria-hidden="true" className="size-3" /> : <Minus aria-hidden="true" className="size-3" />}
            {file.status === 'download-requested' ? COPY.requested
              : file.status === 'request-unconfirmed' ? COPY.unconfirmed : COPY.notRequested}</p>
          {file.omitted ? <p className="text-secondary">{COPY.omitted}</p> : null}
          {file.earlierUnconfirmed ? <p className="text-secondary">{COPY.earlier}</p> : null}
          {file.reason ? <p className="break-words text-primary">{file.reason}</p> : null}
          {file.sourceChanged ? <p className="text-secondary">{COPY.sourceChanged}</p> : null}
          {file.metadata ? <div className="space-y-1 break-words text-secondary">
            <h5 className="font-medium text-primary">{COPY.metadata}</h5>
            <dl className="space-y-1">
              {(['author', 'copyright', 'description'] as const).map((field) => file.metadata?.[field]
                ? <div key={field}><dt>{COPY[field]}</dt><dd className="whitespace-pre-wrap">{file.metadata[field]}</dd></div> : null)}
            </dl>
          </div> : <p className="text-secondary">{COPY.noMetadata}</p>}
        </li>)}
      </ol>
    </> : <p className="text-primary">{receipt.detailsUnavailable === 'oversized'
      ? EXPORT_DELIVERY_RECEIPT_OWNER_COPY.oversized : EXPORT_DELIVERY_RECEIPT_OWNER_COPY.unavailable}</p>}
  </section>;
}
