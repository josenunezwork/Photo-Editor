import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { ChevronRight, CircleHelp, Download } from 'lucide-react';
import { countNoun } from '@/lib/shell/copyFormat';
import { TooltipIconButton } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogIconTile, DialogStatRow, type DialogTone } from '@/ui/primitives/dialogParts';
import type { ExportDeliveryReceipt, ExportDeliveryReceiptCounts } from './exportDeliveryReceiptModel';
import type { ExportDialogVisit } from './useExportSourceReview';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY as COPY, exportDeliveryReceiptSummary } from './exportDeliveryReceiptOwnerCopy';
import { Spot } from '@/ui/primitives/Spot';

export interface ExportDeliveryReceiptReviewProps {
  readonly receipt: ExportDeliveryReceipt;
  readonly onReturn: (origin: HTMLElement) => void;
}

interface ReceiptRequest {
  active: boolean;
  receipt: ExportDeliveryReceipt | null;
  readonly visit: ExportDialogVisit;
  readonly launcher: WeakRef<HTMLButtonElement>;
}
type ReceiptLoad = { phase: 'idle' | 'loading' | 'failed' }
  | { phase: 'ready'; Surface: ComponentType<ExportDeliveryReceiptReviewProps>; request: ReceiptRequest };
interface ReceiptContext {
  readonly receipt: ExportDeliveryReceipt | null;
  readonly open: boolean;
  readonly visit: ExportDialogVisit;
  readonly busy: boolean;
}

function ownsReceiptRequest(request: ReceiptRequest, context: ReceiptContext | null): boolean {
  return request.active && context !== null && context.open && context.visit.active && !context.busy
    && request.visit === context.visit && request.receipt === context.receipt;
}

function receiptTone(receipt: ExportDeliveryReceipt): DialogTone {
  if (receipt.outcome === 'failed') return 'danger';
  if (receipt.outcome === 'finished' && receipt.counts.unconfirmed === 0 && receipt.counts.notRequested === 0) return 'success';
  return 'warn';
}

function receiptOutcomeTitle(outcome: ExportDeliveryReceipt['outcome']): string {
  if (outcome === 'finished') return 'Finished';
  if (outcome === 'stopped') return 'Stopped between files';
  if (outcome === 'source-changed') return 'Ended because the photo changed';
  return 'Ended with an error';
}

function receiptSubtitle(receipt: ExportDeliveryReceipt): string {
  const count = countNoun(receipt.counts.total, 'file');
  return receipt.details ? `${receipt.details.source.documentName} · ${count}` : count;
}

function receiptStats(counts: ExportDeliveryReceiptCounts): readonly { label: string; value: string }[] {
  const stats = [
    { label: 'Sent', value: counts.requested.toString() },
    { label: 'Unsure', value: counts.unconfirmed.toString() },
  ];
  if (counts.notRequested > 0) stats.push({ label: 'Not sent', value: counts.notRequested.toString() });
  if (counts.notRequested === 0 || counts.omitted > 0) stats.push({ label: 'Skipped', value: counts.omitted.toString() });
  return stats;
}

const DISCLOSURE_BUTTON_CLASS =
  'focus-ring inline-flex min-h-11 md:min-h-8 [@media(pointer:coarse)]:min-h-11 items-center gap-1.5 rounded px-2 text-[12px] font-medium text-secondary '
  + 'transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover hover:text-primary active:scale-[.98] '
  + 'aria-disabled:cursor-default aria-disabled:text-[var(--button-disabled-text)] aria-disabled:hover:bg-transparent aria-disabled:hover:text-[var(--button-disabled-text)] aria-disabled:active:scale-100';

/** Details load on a gesture; visit, replacement and closing retire every pending request. */
export function ExportDeliveryReceiptOwner({ receipt, open, visit, busy, onClear }: ReceiptContext & {
  readonly onClear: () => void;
}) {
  const [load, setLoad] = useState<ReceiptLoad>({ phase: 'idle' });
  const requestRef = useRef<ReceiptRequest | null>(null);
  const contextRef = useRef<ReceiptContext | null>(null);

  useLayoutEffect(() => {
    contextRef.current = { receipt, open, visit, busy };
    setLoad((current) => current.phase === 'idle' ? current : { phase: 'idle' });
    return () => {
      contextRef.current = null;
      if (requestRef.current) {
        requestRef.current.active = false;
        requestRef.current.receipt = null;
      }
      requestRef.current = null;
    };
  }, [receipt, open, visit, busy]);

  const launch = (launcher: HTMLButtonElement) => {
    const context = contextRef.current;
    if (!context?.receipt || !context.open || !context.visit.active || context.busy || requestRef.current) return;
    const request: ReceiptRequest = {
      active: true, receipt: context.receipt, visit: context.visit, launcher: new WeakRef(launcher),
    };
    requestRef.current = request;
    setLoad({ phase: 'loading' });
    void import('@/ui/dialogs/export-delivery-review-lazy/ExportDeliveryReceiptReview').then(
      ({ ExportDeliveryReceiptReview }) => {
        if (requestRef.current !== request || !ownsReceiptRequest(request, contextRef.current)) return;
        setLoad({ phase: 'ready', Surface: ExportDeliveryReceiptReview, request });
      },
      () => {
        if (requestRef.current !== request || !ownsReceiptRequest(request, contextRef.current)) return;
        request.active = false;
        request.receipt = null;
        requestRef.current = null;
        setLoad({ phase: 'failed' });
      },
    );
  };

  const returnToSummary = (origin: HTMLElement) => {
    const request = requestRef.current;
    if (!request || !ownsReceiptRequest(request, contextRef.current)) return;
    const target = request.launcher.deref();
    const dialog = origin.closest<HTMLElement>('[role="dialog"]');
    const ownsFocus = document.hasFocus() && document.visibilityState === 'visible'
      && origin.isConnected && document.activeElement === origin && dialog?.isConnected
      && !origin.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"]');
    request.active = false;
    request.receipt = null;
    requestRef.current = null;
    setLoad({ phase: 'idle' });
    if (ownsFocus && target?.isConnected && dialog?.contains(target)
      && target.closest('[role="dialog"]') === dialog && !target.disabled
      && !target.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"]')
      && target.getClientRects().length > 0) target.focus();
  };

  const showing = load.phase === 'ready' && load.request.active && open && visit.active && !busy
    && load.request.visit === visit && load.request.receipt === receipt;
  const statusText = load.phase === 'loading' ? COPY.loading : load.phase === 'failed' ? COPY.failed : !receipt ? COPY.empty : '';
  const subtitle = receipt ? receiptSubtitle(receipt) : '';

  return <section aria-label={COPY.title} className="space-y-3 rounded-floating bg-elevated p-3">
    {receipt ? <>
      <div className="flex items-center gap-2.5">
        {receiptTone(receipt) === 'success' ? <Spot name="exported" size={64} /> : <DialogIconTile icon={Download} tone={receiptTone(receipt)} />}
        <div className="min-w-0 flex-1">
          <p className="break-words text-[13px] font-semibold leading-4 text-primary">{receiptOutcomeTitle(receipt.outcome)}</p>
          <p className="truncate text-[11px] leading-4 text-secondary" title={subtitle}>{subtitle}</p>
        </div>
        <TooltipIconButton label="About this record" side="left" size="sm" tooltip={COPY.historical}>
          <CircleHelp aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
        </TooltipIconButton>
      </div>
      <DialogStatRow label={exportDeliveryReceiptSummary(receipt.counts)} stats={receiptStats(receipt.counts)} />
      {receipt.counts.earlierUnconfirmed > 0 ? (
        <p className="text-[11px] leading-4 text-muted">
          {countNoun(receipt.counts.earlierUnconfirmed, 'file was unsure earlier', 'files were unsure earlier')}.
        </p>
      ) : null}
      {receipt.detailsUnavailable ? (
        <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary">
          {receipt.detailsUnavailable === 'oversized' ? COPY.oversized : COPY.unavailable}
        </p>
      ) : null}
    </> : null}
    <p
      aria-atomic="true"
      className={statusText ? (load.phase === 'failed' ? 'text-[12px] leading-4 text-ai-error-raised' : 'text-[12px] leading-4 text-secondary') : 'sr-only'}
      role="status"
    >
      {statusText}
    </p>
    {/* Nothing to review or clear yet: the empty line above is the whole state, with no dead buttons. */}
    {receipt ? <div className="flex flex-wrap items-center justify-between gap-2">
      <button
        aria-controls={showing ? 'export-delivery-receipt-review' : undefined}
        aria-disabled={busy || load.phase === 'loading'}
        aria-expanded={showing}
        className={DISCLOSURE_BUTTON_CLASS}
        data-export-receipt-toggle
        onClick={(event) => {
          if (showing) returnToSummary(event.currentTarget);
          else launch(event.currentTarget);
        }}
        type="button"
      >
        <ChevronRight
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-pro ${showing ? 'rotate-90' : ''}`}
          strokeWidth={2}
        />
        {load.phase === 'failed' ? COPY.retryReview : COPY.review}
      </button>
      <button
        aria-description={COPY.lifetime}
        aria-disabled={busy}
        className={`${DIALOG_CANCEL_BUTTON_CLASS} px-2`}
        data-export-receipt-clear
        onClick={() => {
          const context = contextRef.current;
          if (!context?.receipt || !context.open || !context.visit.active || context.busy) return;
          if (requestRef.current) {
            requestRef.current.active = false;
            requestRef.current.receipt = null;
          }
          requestRef.current = null;
          setLoad({ phase: 'idle' });
          onClear();
        }}
        title={COPY.lifetime}
        type="button"
      >
        {COPY.clear}
      </button>
    </div> : null}
    {showing && load.phase === 'ready' && load.request.receipt
      ? <load.Surface receipt={load.request.receipt} onReturn={returnToSummary} /> : null}
  </section>;
}
