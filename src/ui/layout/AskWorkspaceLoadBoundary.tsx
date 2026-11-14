import { Component, createContext, createElement, lazy, useContext, useEffect, useRef, useState, type Attributes, type ComponentType, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { isRecord } from '@/lib/guards';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { ASK_WORKSPACE_LOAD_COPY } from './askWorkspaceLoadCopy';

export const ASK_WORKSPACE_RETRY_COPY = Object.freeze({
  ...ASK_WORKSPACE_LOAD_COPY,
  message: 'Ask could not load. Try again.',
  offline: 'You are offline, so Ask could not load.',
  retry: 'Try Again',
  reconnecting: 'Back online. Trying Ask again…',
});
const COPY = ASK_WORKSPACE_RETRY_COPY;

export interface AskWorkspaceLoadBoundaryProps {
  readonly children: ReactNode;
  readonly onRetry?: () => void;
  readonly onReturnToEditor: () => void;
  readonly onOpenHub?: () => void;
  /** The sheet presentation paints over an isolated editor; the dock one sits in the grid. */
  readonly presentation?: 'column' | 'sheet';
  readonly returnFocusRef?: RefObject<HTMLElement | null>;
}

const LoadComplete = createContext<() => void>(() => undefined);

/** Rollup may expose a named module through a namespace export in a shared chunk. */
export function namedLazyModule<Props extends object>(module: Record<string, unknown>, name: string): { default: ComponentType<Props> } {
  const namespace = Object.values(module).find((value) => isRecord(value) && name in value);
  const component = module[name] ?? (isRecord(namespace) ? namespace[name] : undefined);
  if (typeof component !== 'function') throw new TypeError('Failed to fetch dynamically imported module: missing component export');
  return { default: component as ComponentType<Props> };
}

/** Reset only the lazy identity; the editor and its history remain mounted. */
export function retryableLazy<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>, recover?: (url: string) => Promise<{ default: ComponentType<Props> }>) {
  let failedUrl: URL | null = null;
  let attempt = 0;
  const makeLazy = () => lazy(async () => {
    let module: { default: ComponentType<Props> };
    try {
      if (failedUrl && recover && navigator.onLine !== false) {
        const url = new URL(failedUrl);
        // A fragment resets the module identity without changing the worker cache key.
        url.hash = `ask-retry=${++attempt}`;
        module = await recover(url.href);
      } else {
        module = await load();
      }
    } catch (error) {
      // Native module maps retain failed fetches; only a same-origin module URL may be retried.
      const match = error instanceof Error && isModulePreloadError(error)
        ? error.message.match(/https?:\/\/[^\s]+/u) : null;
      if (match) {
        const url = new URL(match[0]);
        if (url.origin === window.location.origin) failedUrl = url;
      }
      throw error;
    }
    if (!module?.default) throw new TypeError('Failed to fetch dynamically imported module: empty preload result');
    return module;
  });
  let Current = makeLazy();
  function Retryable(props: Props) {
    const complete = useContext(LoadComplete);
    useEffect(complete, [complete]);
    return createElement(Current, props as Attributes & ComponentProps<typeof Current>);
  }
  Retryable.retry = () => { Current = makeLazy(); };
  return Retryable;
}

/** Module failures stay local so recovery never replaces the open editor. */
export class AskWorkspaceLoadBoundary extends Component<AskWorkspaceLoadBoundaryProps, { error: Error | null; reconnecting: boolean }> {
  state = { error: null as Error | null, reconnecting: false };
  private retriedOnline = false;

  static getDerivedStateFromError(error: Error): { error: Error } { return { error }; }

  private retry = (automatic = false): void => {
    if (!this.props.onRetry || (automatic && this.retriedOnline)) return;
    if (automatic) this.retriedOnline = true;
    this.props.onRetry();
    this.setState({ error: null, reconnecting: automatic });
  };

  private loaded = (): void => {
    if (this.state.reconnecting) this.setState({ reconnecting: false });
  };

  render(): ReactNode {
    if (!this.state.error) return <LoadComplete.Provider value={this.loaded}>
      {this.state.reconnecting ? <p role="status" className="px-4 py-2 text-[12px] text-secondary">{COPY.reconnecting}</p> : null}
      {this.props.children}
    </LoadComplete.Provider>;
    if (!isModulePreloadError(this.state.error)) throw this.state.error;
    return <AskWorkspaceLoadFailure onReturnToEditor={this.props.onReturnToEditor}
      onRetry={this.props.onRetry ? this.retry : undefined} onReconnect={() => this.retry(true)}
      onOpenHub={this.props.onOpenHub} presentation={this.props.presentation} returnFocusRef={this.props.returnFocusRef} />;
  }
}

function AskWorkspaceLoadFailure({ onReturnToEditor, onOpenHub, presentation, returnFocusRef, onRetry, onReconnect }: Omit<AskWorkspaceLoadBoundaryProps, 'children'> & { onReconnect: () => void }) {
  const primaryButton = useRef<HTMLButtonElement>(null);
  const [offline, setOffline] = useState(navigator.onLine === false);
  useEffect(() => { primaryButton.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const online = () => { setOffline(false); onReconnect(); };
    const offline = () => setOffline(true);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [onReconnect]);
  function returnToEditor() {
    onReturnToEditor();
    requestAnimationFrame(() => {
      const target = returnFocusRef?.current;
      if (target?.isConnected && !target.closest('[inert]')) target.focus({ preventScroll: true });
    });
  }
  // The sheet presentation isolates the editor behind a fixed backdrop, so this surface must
  // stack above it exactly like the workspace it replaces. A surface nobody can click is not a
  // recovery: it is a second failure on top of the first.
  return <section className={presentation === 'sheet'
    ? 'grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-4 text-[12px] text-primary'
    : 'grid min-h-0 content-start gap-3 overflow-y-auto border border-border bg-panel p-4 text-[12px] text-primary'}
    aria-label={presentation === 'sheet' ? undefined : COPY.title}
    onKeyDown={(event) => {
      if (presentation !== 'sheet' || event.key !== 'Escape') return;
      event.preventDefault();
      returnToEditor();
    }}>
    <div role="alert"><h2 className="text-[13px] font-medium" id="agent-workspace-modal-title">{COPY.title}</h2>
      <p className="mt-2 leading-5 text-secondary">{offline ? COPY.offline : COPY.message}</p></div>
    <div className="flex flex-wrap gap-2">
      {onRetry ? <button type="button" ref={primaryButton} className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 py-2 text-white hover:bg-action-hover" onClick={() => onRetry()}>{COPY.retry}</button> : null}
      <button type="button" ref={onRetry ? undefined : primaryButton} className="focus-ring min-h-11 rounded border border-border px-3 py-2 hover:bg-hover" onClick={returnToEditor}>{COPY.returnToEditor}</button>
      {onOpenHub ? <button type="button" className="focus-ring min-h-11 rounded border border-border px-3 py-2 hover:bg-hover" onClick={onOpenHub}>{COPY.openHub}</button> : null}
    </div>
  </section>;
}
