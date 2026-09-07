import { Component, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { ASK_WORKSPACE_LOAD_COPY as COPY } from './askWorkspaceLoadCopy';

export interface AskWorkspaceLoadBoundaryProps {
  readonly children: ReactNode;
  readonly onReturnToEditor: () => void;
  readonly onOpenHub?: () => void;
  readonly returnFocusRef?: RefObject<HTMLElement | null>;
}

/** The editor stays outside this boundary. A cached React.lazy rejection is not retryable here. */
export class AskWorkspaceLoadBoundary extends Component<AskWorkspaceLoadBoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } { return { error }; }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    if (!isModulePreloadError(this.state.error)) throw this.state.error;
    return <AskWorkspaceLoadFailure onReturnToEditor={this.props.onReturnToEditor}
      onOpenHub={this.props.onOpenHub} returnFocusRef={this.props.returnFocusRef} />;
  }
}

function AskWorkspaceLoadFailure({ onReturnToEditor, onOpenHub, returnFocusRef }: Omit<AskWorkspaceLoadBoundaryProps, 'children'>) {
  const returnButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { returnButton.current?.focus({ preventScroll: true }); }, []);
  function returnToEditor() {
    onReturnToEditor();
    requestAnimationFrame(() => {
      const target = returnFocusRef?.current;
      if (target?.isConnected && !target.closest('[inert]')) target.focus({ preventScroll: true });
    });
  }
  return <section className="grid min-h-0 gap-3 overflow-y-auto border border-border bg-panel p-4 text-[12px] text-primary"
    aria-label={COPY.title}>
    <div role="alert"><h2 className="text-[13px] font-medium">{COPY.title}</h2>
      <p className="mt-2 leading-5 text-secondary">{COPY.message}</p></div>
    <div className="flex flex-wrap gap-2">
      <button type="button" ref={returnButton} className="focus-ring min-h-11 rounded border border-border px-3 py-2 hover:bg-hover" onClick={returnToEditor}>{COPY.returnToEditor}</button>
      {onOpenHub ? <button type="button" className="focus-ring min-h-11 rounded border border-border px-3 py-2 hover:bg-hover" onClick={onOpenHub}>{COPY.openHub}</button> : null}
    </div>
  </section>;
}
