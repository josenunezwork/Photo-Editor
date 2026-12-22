import { TriangleAlert, X } from 'lucide-react';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { DOCUMENT_TAB_RECOVERY_COPY as COPY } from './documentTabRecoveryCopy';
import type { DocumentTabRecoveryView } from './useDocumentTabRecovery';

export function DocumentTabRecovery({ view, onRetry, onDismiss }: {
  view: DocumentTabRecoveryView | null;
  onRetry: (view: DocumentTabRecoveryView, origin: HTMLButtonElement) => void;
  onDismiss: (view: DocumentTabRecoveryView) => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-x-2 top-full z-20 flex justify-center pt-2">
      <span aria-atomic="true" aria-live="polite" className="sr-only" role="status">
        {view && !view.pending ? `${view.heading}. ${view.reason}` : ''}
      </span>
      {view ? (
        <section aria-label={COPY.label} data-document-tab-recovery
          className="pointer-events-auto max-h-[min(50vh,20rem)] w-full max-w-lg overflow-y-auto rounded-floating border border-warn-border bg-panel px-3 py-2 text-[12px] leading-4 text-primary shadow-floating"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.preventDefault(); event.stopPropagation(); onDismiss(view);
            }
          }}>
          <div className="flex items-start gap-1.5">
            <TriangleAlert aria-hidden="true" className="mt-0.5 shrink-0 text-warn" data-document-tab-recovery-icon size={14} />
            <p className="min-w-0 flex-1 break-words font-medium">{view.heading}</p>
            <Tooltip content={COPY.dismiss} side="bottom">
              <button aria-label={COPY.dismiss}
                className="btn btn-ghost focus-ring mo-press -mr-1.5 -mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                onClick={() => onDismiss(view)} type="button"><X aria-hidden="true" size={14} /></button>
            </Tooltip>
          </div>
          <p className="mt-1 break-words text-secondary">{view.reason}</p>
          {view.disposition === 'refused' && view.action === 'close' ? <p className="mt-1 text-secondary">{COPY.closeHint}</p> : null}
          {view.blocked && view.disposition === 'refused' ? <p className="mt-1 text-secondary">{COPY.busy}</p> : null}
          {view.disposition === 'refused' ? (
            <div className="mt-2 flex justify-end">
              <button aria-disabled={view.pending || view.blocked}
                className="btn btn-quiet focus-ring mo-press min-h-7 rounded border border-transparent bg-button-fill px-2 font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                onClick={(event) => { if (!view.pending && !view.blocked) onRetry(view, event.currentTarget); }} type="button">
                <SteadyLabel busy={view.pending} rest={COPY.retry} working={COPY.retrying} />
              </button>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
