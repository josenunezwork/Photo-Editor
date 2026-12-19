import { Component, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { HISTORY_CLEAR_COPY as copy } from '@/lib/history/historyClearCopy';
import { isModulePreloadError } from '@/lib/platform/errorLog';

interface HistoryClearLoadBoundaryProps {
  children: ReactNode;
  visit: object;
  onFailure: (visit: object) => void;
}

type HistoryClearLoadBoundaryState = { failed: false } | { failed: true; error: unknown };

/** Module-load failures retire only this review; application faults reach the outer boundary. */
export class HistoryClearLoadBoundary extends Component<HistoryClearLoadBoundaryProps, HistoryClearLoadBoundaryState> {
  state: HistoryClearLoadBoundaryState = { failed: false };

  static getDerivedStateFromError(error: unknown): HistoryClearLoadBoundaryState {
    return { failed: true, error };
  }

  componentDidCatch(error: unknown): void {
    if (isModulePreloadError(error)) this.props.onFailure(this.props.visit);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (!isModulePreloadError(this.state.error)) throw this.state.error;
    return null;
  }
}

export function HistoryClearLoadFailureNotice({ focusId, visit, onDismiss }: {
  focusId: string;
  visit: object;
  onDismiss: (visit: object) => void;
}) {
  return createPortal(
    <div
      className="fixed bottom-10 left-1/2 z-[60] flex w-[min(440px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded border border-border bg-panel px-3 py-2.5 text-[12px] text-primary shadow-xl shadow-black/30"
      data-history-clear-visit={focusId}
    >
      <p aria-atomic="true" aria-live="polite" className="min-w-0 flex-1" role="status">{copy.loadFailure}</p>
      <button
        aria-label={copy.dismissLoadFailure}
        className="focus-ring min-h-9 shrink-0 rounded border border-control bg-input px-2 py-1 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover [@media(pointer:coarse)]:min-h-11"
        onClick={() => onDismiss(visit)}
        type="button"
      >
        {copy.dismiss}
      </button>
    </div>,
    globalThis.document.body,
  );
}
