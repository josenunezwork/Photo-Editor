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
  readonly visible?: boolean;
}

function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** Ask keeps its dock or sheet while a fresh lazy identity retries the import. */
export class AskWorkspaceLoadBoundary extends Component<
  AskWorkspaceLoadBoundaryProps,
  { error: Error | null; attempts: number; failedOffline: boolean }
> {
  state = { error: null as Error | null, attempts: 0, failedOffline: false };

  static getDerivedStateFromError(error: Error) {
    return { error, failedOffline: isNavigatorOffline() && !isStaleChunkError(error) };
  }

  componentDidUpdate(previous: AskWorkspaceLoadBoundaryProps): void {
    // Ask stays mounted behind `hidden` when closed; reopening after a failure
    // should start a fresh attempt instead of leaving the stale error card up.
    if (this.state.error && previous.visible === false && this.props.visible === true) {
      this.props.onRetry?.();
      this.setState({ error: null, failedOffline: false });
    }
  }

  private retry = () => {
    this.props.onRetry?.();
    this.setState(({ attempts, failedOffline }) => ({
      error: null,
      // Offline clicks cannot resolve a missing chunk; do not count them toward escalating to a full reload.
      attempts: failedOffline || isNavigatorOffline() ? attempts : attempts + 1,
      failedOffline: false,
    }));
  };

  render(): ReactNode {
    const { error, attempts, failedOffline } = this.state;
    if (!error) return this.props.children;
    if (!isModulePreloadError(error)) throw error;
    if (this.props.visible === false) return null;
    const stale = isStaleChunkError(error);
    const offline = failedOffline || (!stale && isNavigatorOffline());
    return (
      <AskWorkspaceLoadFailure
        {...this.props}
        offline={offline}
        offerReload={!offline && (attempts > 0 || stale)}
        onRetry={this.props.onRetry ? this.retry : undefined}
        stale={stale}
      />
    );
  }
}

function AskWorkspaceLoadFailure({
  onReturnToEditor,
  onOpenHub,
  presentation,
  returnFocusRef,
  onRetry,
  checkpoint,
  reload,
  offerReload,
  stale,
  offline,
}: AskWorkspaceLoadBoundaryProps & { offerReload: boolean; stale: boolean; offline: boolean }) {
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
    <LazySurfaceFailure name="Ask" onRetry={onRetry} offerReload={offerReload} stale={stale} offline={offline} checkpoint={checkpoint} reload={reload} />
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center justify-center rounded border border-transparent bg-button-fill px-3 font-medium text-primary hover:bg-button-fill-hover" onClick={returnToEditor}>{COPY.returnToEditor}</button>
      {onOpenHub ? <button type="button" className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center justify-center rounded border border-transparent bg-button-fill px-3 font-medium text-primary hover:bg-button-fill-hover" onClick={onOpenHub}>{COPY.openHub}</button> : null}
    </div>
  </section>;
}
