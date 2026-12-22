import { Component, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle } from 'lucide-react';

import { isModulePreloadError } from '@/lib/platform/errorLog';

import { DOCUMENT_NAVIGATOR_COPY as copy } from './documentNavigatorCopy';
import type { DocumentNavigatorVisit } from './useDocumentNavigatorLauncher';

interface DocumentNavigatorLoadBoundaryProps {
  children: ReactNode;
  visit: DocumentNavigatorVisit;
  onFailure: (visit: DocumentNavigatorVisit) => void;
}

type DocumentNavigatorLoadBoundaryState = { failed: false } | { failed: true; error: unknown };

/** Only recognized module-load failures retire this visit; application faults reach the outer boundary. */
export class DocumentNavigatorLoadBoundary extends Component<DocumentNavigatorLoadBoundaryProps, DocumentNavigatorLoadBoundaryState> {
  state: DocumentNavigatorLoadBoundaryState = { failed: false };

  static getDerivedStateFromError(error: unknown): DocumentNavigatorLoadBoundaryState {
    return { failed: true, error };
  }

  componentDidCatch(error: unknown): void {
    if (isModulePreloadError(error)) this.props.onFailure(this.props.visit);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const { error } = this.state;
    if (!isModulePreloadError(error)) throw error;
    return null;
  }
}

export function DocumentNavigatorLoadFailureNotice({ onDismiss }: { onDismiss: () => void }) {
  return createPortal(
    <div aria-atomic="true" aria-live="assertive" className="fixed bottom-10 left-1/2 z-over-dialog flex w-[min(440px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-floating border border-danger bg-danger-surface px-3 py-2.5 text-[12px] text-primary shadow-floating" role="alert">
      <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-danger" />
      <p className="min-w-0 flex-1">{copy.loadFailure}</p>
      <button aria-label={copy.dismissLoadFailure} className="btn btn-quiet focus-ring mo-press min-h-7 shrink-0 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" onClick={onDismiss} type="button">{copy.dismiss}</button>
    </div>,
    globalThis.document.body,
  );
}
