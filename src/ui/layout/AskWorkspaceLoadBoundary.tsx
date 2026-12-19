import { Component, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { isStaleChunkError } from '@/lib/platform/retryableLazy';
import { LazySurfaceFailure, type LazySurfaceBoundaryProps } from './LazySurfaceBoundary';
import { ASK_WORKSPACE_LOAD_COPY as COPY } from './askWorkspaceLoadCopy';
export { retryableLazy } from '@/lib/platform/retryableLazy';

export interface AskWorkspaceLoadBoundaryProps {
  readonly children: ReactNode;
  readonly onRetry?: () => void;
  readonly onReturnToEditor: () => void;
  readonly onOpenHub?: () => void;
  readonly presentation?: 'column' | 'sheet';
  readonly returnFocusRef?: RefObject<HTMLElement | null>;
  readonly checkpoint?: LazySurfaceBoundaryProps['checkpoint'];
  readonly reload?: () => void;
}

/** Ask keeps its dock or sheet while a fresh lazy identity retries the import. */
export class AskWorkspaceLoadBoundary extends Component<AskWorkspaceLoadBoundaryProps, { error: Error | null; attempts: number }> {
  state = { error: null as Error | null, attempts: 0 };
  static getDerivedStateFromError(error: Error) { return { error }; }
  private retry = () => {
    this.props.onRetry?.();
    this.setState(({ attempts }) => ({ error: null, attempts: attempts + 1 }));
  };
  render(): ReactNode {
    const { error, attempts } = this.state;
    if (!error) return this.props.children;
    if (!isModulePreloadError(error)) throw error;
    return <AskWorkspaceLoadFailure {...this.props} onRetry={this.props.onRetry ? this.retry : undefined}
      offerReload={attempts > 0 || isStaleChunkError(error)} stale={isStaleChunkError(error)} />;
  }
}

function AskWorkspaceLoadFailure({ onReturnToEditor, onOpenHub, presentation, returnFocusRef, onRetry, checkpoint, reload, offerReload, stale }: AskWorkspaceLoadBoundaryProps & { offerReload: boolean; stale: boolean }) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => { root.current?.querySelector('button')?.focus({ preventScroll: true }); }, []);
  function returnToEditor() {
    onReturnToEditor();
    // The opener recorded at open time may be gone once Ask stays mounted between openings, and the page
    // behind a sheet stays inert until the close has been committed: fall back to Ask's own button and
    // look again on the following frame.
    const focusOpener = (attempt: number) => requestAnimationFrame(() => {
      const target = [returnFocusRef?.current, document.querySelector<HTMLElement>('[data-agent-run-topbar-shortcut]')]
        .find((element): element is HTMLElement => Boolean(element?.isConnected && !element.closest('[inert]')));
      if (target) target.focus({ preventScroll: true });
      else if (attempt < 2) focusOpener(attempt + 1);
    });
    focusOpener(0);
  }
  return <section ref={root} aria-label={presentation === 'sheet' ? undefined : COPY.title}
    className="grid min-h-0 content-start gap-3 overflow-y-auto bg-panel p-4 text-[12px] text-primary"
    onKeyDown={(event) => { if (presentation === 'sheet' && event.key === 'Escape') { event.preventDefault(); returnToEditor(); } }}>
    <h2 id="agent-workspace-modal-title" className="text-[13px] font-medium">{COPY.title}</h2>
    <LazySurfaceFailure name="Ask" onRetry={onRetry} offerReload={offerReload} stale={stale} checkpoint={checkpoint} reload={reload} />
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center justify-center rounded border border-transparent bg-button-fill px-3 font-medium text-primary hover:bg-button-fill-hover" onClick={returnToEditor}>{COPY.returnToEditor}</button>
      {onOpenHub ? <button type="button" className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center justify-center rounded border border-transparent bg-button-fill px-3 font-medium text-primary hover:bg-button-fill-hover" onClick={onOpenHub}>{COPY.openHub}</button> : null}
    </div>
  </section>;
}
