import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { ExportDeliveryReceipt } from './exportDeliveryReceiptModel';
import type { ExportDialogVisit } from './useExportSourceReview';
import {
  EXPORT_DELIVERY_RECEIPT_OWNER_COPY as COPY, exportDeliveryReceiptOmissions, exportDeliveryReceiptSummary,
} from './exportDeliveryReceiptOwnerCopy';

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

/** Historical details load on a gesture; visit, replacement and closing retire every pending request. */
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
  return <section aria-label={COPY.title} className="space-y-2 rounded border border-border bg-panel p-3">
    <h3 className="text-[12px] font-semibold text-primary">{COPY.title}</h3>
    {receipt ? <>
      <p className="text-[11px] leading-4 text-primary">{exportDeliveryReceiptSummary(receipt.counts)}</p>
      <p className="text-[10px] leading-4 text-secondary">{exportDeliveryReceiptOmissions(receipt.counts)}</p>
      <p className="text-[10px] leading-4 text-secondary">{COPY.historical}</p>
      {receipt.detailsUnavailable ? <p className="text-[10px] leading-4 text-primary">
        {receipt.detailsUnavailable === 'oversized' ? COPY.oversized : COPY.unavailable}
      </p> : null}
    </> : null}
    <p className="text-[10px] leading-4 text-primary" role="status" aria-atomic="true">
      {load.phase === 'loading' ? COPY.loading : load.phase === 'failed' ? COPY.failed : !receipt ? COPY.empty : ''}
    </p>
    {/* Nothing to review or clear yet: the empty line above is the whole state, with no dead buttons. */}
    {receipt ? <div className="flex flex-wrap gap-2">
      <button aria-disabled={busy || load.phase === 'loading' || showing}
        aria-expanded={showing} aria-controls={showing ? 'export-delivery-receipt-review' : undefined}
        className="focus-ring min-h-8 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
        onClick={(event) => launch(event.currentTarget)} type="button">
        {load.phase === 'failed' ? COPY.retryReview : COPY.review}
      </button>
      <button aria-description={COPY.lifetime} aria-disabled={busy}
        className="focus-ring min-h-8 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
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
        }} title={COPY.lifetime} type="button">{COPY.clear}</button>
    </div> : null}
    {showing && load.phase === 'ready' && load.request.receipt
      ? <load.Surface receipt={load.request.receipt} onReturn={returnToSummary} /> : null}
  </section>;
}
