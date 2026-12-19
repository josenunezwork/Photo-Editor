import { Check, Minus, TriangleAlert, X } from 'lucide-react';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { ExportDeliveryReceiptReviewProps } from '@/ui/dialogs/ExportDeliveryReceiptOwner';
import type { ExportDeliveryReceiptFile } from '@/ui/dialogs/exportDeliveryReceiptModel';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY } from '@/ui/dialogs/exportDeliveryReceiptOwnerCopy';
import { IconButton } from '@/ui/primitives/IconButton';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, type DialogFact } from '@/ui/primitives/dialogParts';
import {
  EXPORT_DELIVERY_RECEIPT_COPY as COPY, exportReceiptByteLimit, exportReceiptFileCount,
  exportReceiptFileSettings, exportReceiptFileValue, exportReceiptMoreFiles, exportReceiptOutcome,
  exportReceiptScope, exportReceiptSource,
} from './exportDeliveryReceiptCopy';

function fileStatusText(status: ExportDeliveryReceiptFile['status']): string {
  if (status === 'download-requested') return COPY.requested;
  if (status === 'request-unconfirmed') return COPY.unconfirmed;
  return COPY.notRequested;
}

function fileToFact(file: ExportDeliveryReceiptFile): DialogFact {
  if (file.status === 'download-requested') {
    return { glyph: Check, label: file.fileName, tone: 'success', value: exportReceiptFileValue(file) };
  }
  if (file.status === 'request-unconfirmed') {
    return { glyph: TriangleAlert, label: file.fileName, tone: 'warn', value: exportReceiptFileValue(file) };
  }
  return {
    glyph: Minus,
    label: file.fileName,
    tone: file.reason ? 'danger' : 'muted',
    value: exportReceiptFileValue(file),
  };
}

/** In-place metadata inspection receives no live record or delivery callback. */
export function ExportDeliveryReceiptReview({ receipt, onReturn }: ExportDeliveryReceiptReviewProps) {
  const details = receipt.details;
  const notableFiles = details
    ? details.files.filter((file) => Boolean(file.reason || file.omitted || file.earlierUnconfirmed || file.sourceChanged))
    : [];

  return <section
    aria-label={COPY.title}
    className="space-y-3 border-t border-hairline pt-3 text-[12px] leading-5"
    id="export-delivery-receipt-review"
  >
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <h4 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.title}</h4>
        {details ? <span className="min-w-0 break-words text-[11px] text-muted">{exportReceiptScope(details.scope)}</span> : null}
      </div>
      <IconButton label={COPY.close} onClick={(event) => onReturn(event.currentTarget)} size="sm">
        <X aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
      </IconButton>
    </div>

    {details ? <>
      <DialogChecklist
        facts={details.files.map(fileToFact)}
        label={COPY.filesLabel}
        moreLabel={exportReceiptMoreFiles}
      />
      {notableFiles.length > 0 ? <ul aria-label={COPY.notesLabel} className="space-y-1.5">
        {notableFiles.map((file, index) => (
          <li
            className="space-y-0.5 rounded-floating bg-warn-surface px-3 py-2 text-[11px] leading-4 text-primary"
            key={`${file.fileName}-${index.toString()}`}
          >
            <p className="break-all font-medium">{file.fileName}</p>
            {file.reason ? <p className="break-words">{file.reason}</p> : null}
            {file.omitted ? <p className="text-secondary">{COPY.omitted}</p> : null}
            {file.earlierUnconfirmed ? <p className="text-secondary">{COPY.earlier}</p> : null}
            {file.sourceChanged ? <p className="text-secondary">{COPY.sourceChanged}</p> : null}
          </li>
        ))}
      </ul> : null}
    </> : <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary">
      {receipt.detailsUnavailable === 'oversized'
        ? EXPORT_DELIVERY_RECEIPT_OWNER_COPY.oversized
        : EXPORT_DELIVERY_RECEIPT_OWNER_COPY.unavailable}
    </p>}

    {/* Internal IDs, revision numbers, and browser-download caveats stay tucked out of the main view. */}
    <DialogDetails summary={COPY.supportDetails}>
      <div className="space-y-3 rounded-floating bg-control-fill p-3 text-[11px] leading-4 text-secondary">
        <div className="space-y-1.5">
          <p className="font-medium text-primary">{exportReceiptOutcome(receipt.outcome)}</p>
          <p>{COPY.plan}</p>
          <p>{COPY.handoff}</p>
          <p>{COPY.names}</p>
        </div>
        {details ? <>
          <dl className="space-y-1.5 border-t border-hairline pt-2.5 break-words">
            <div><dt className="font-medium text-primary">{COPY.source}</dt><dd>{exportReceiptSource(details.source)}</dd></div>
            <div><dt className="font-medium text-primary">{COPY.scope}</dt><dd>{exportReceiptScope(details.scope)}</dd></div>
            <div><dt className="font-medium text-primary">{COPY.sourceId}</dt><dd className="break-all font-mono">{details.source.documentId}</dd></div>
            {details.source.activeLayerId ? (
              <div><dt className="font-medium text-primary">{COPY.layerId}</dt><dd className="break-all font-mono">{details.source.activeLayerId}</dd></div>
            ) : null}
          </dl>
          <p>{exportReceiptFileCount(receipt.counts.total, details.queuedCount)}</p>
          <ol className="divide-y divide-hairline border-t border-hairline">
            {details.files.map((file, index) => (
              <li className="space-y-1 py-2.5 first:pt-2.5 last:pb-0" key={`${file.fileName}-${index.toString()}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="break-all font-medium text-primary">{file.fileName}</span>
                  <span className="shrink-0 text-secondary">{fileStatusText(file.status)}</span>
                </div>
                {file.plannedFileName !== file.fileName ? (
                  <p className="break-all">{COPY.plannedName}: {file.plannedFileName}</p>
                ) : null}
                <p className="tabular-nums">{COPY.dimensions}: {dimensionText(file.width, file.height)}</p>
                <p className="break-words">{COPY.settings}: {exportReceiptFileSettings(file)}</p>
                <p>{exportReceiptByteLimit(file.maxBytes)}</p>
                {file.metadata ? <dl className="space-y-0.5 pt-0.5 break-words">
                  <dt className="font-medium text-primary">{COPY.metadata}</dt>
                  {(['author', 'copyright', 'description'] as const).map((field) => file.metadata?.[field]
                    ? <dd className="whitespace-pre-wrap" key={field}>{COPY[field]}: {file.metadata[field]}</dd> : null)}
                </dl> : <p>{COPY.noMetadata}</p>}
              </li>
            ))}
          </ol>
        </> : null}
      </div>
    </DialogDetails>
  </section>;
}
